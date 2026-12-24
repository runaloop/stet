import posix from "node:path/posix";
import { walk, type Node } from "./sexpr.ts";

export type DefKind = "function" | "method" | "class" | "object" | "interface" | "type" | "enum" | "variable" | "property" | "field";

/** A declaration of a name: the line the name is on, and the last line of what it declares. */
export interface Def {
  name: string;
  kind: DefKind;
  line: number;
  end: number;
}

/**
 * A name the file brings in from `spec`. `name` is the name as this file uses it; null when every name may come
 * from there (`require("./x")`, `import a.b.c`). `from`: Python's `from … import`.
 */
export interface Imported {
  name: string | null;
  spec: string;
  from?: true;
}

type Text = (n: Node) => string;
type Rule = (n: Node, t: Text) => Def | null;

/** Leaves that are names, as opposed to strings, comments and keywords. */
const NAME_LEAF = /^(identifier|property_identifier|type_identifier|private_property_identifier|simple_identifier)$/;

/**
 * Whether `n` is declared where the file declares things: in one of `scopes`, directly or through the nodes a parser
 * wraps a declaration in (`export_statement`, `decorated_definition`, an error node at the top). What is declared in
 * a function body is not: a local `const` is no place to jump to.
 */
function inScope(n: Node, scopes: readonly string[], through: readonly string[]): boolean {
  for (let p: Node | null = n; p; p = p.parent) {
    if (scopes.includes(p.kind)) return true;
    if (p !== n && !through.includes(p.kind)) return false;
  }
  return false;
}

/** The child in the `name` field is the declared name. */
function named(kind: DefKind, scopes: readonly string[], through: readonly string[]): Rule {
  return (n, t) => {
    const name = n.children.find((c) => c.field === "name");
    return name && NAME_LEAF.test(name.kind) && inScope(n, scopes, through) ? { name: t(name), kind, line: name.sl + 1, end: n.el + 1 } : null;
  };
}

/** The first child of a kind is the declared name: the grammars that give it no field. */
function first(child: string, kind: DefKind, scopes: readonly string[], through: readonly string[]): Rule {
  return (n, t) => {
    const name = n.children.find((c) => c.kind === child);
    return name && inScope(n, scopes, through) ? { name: t(name), kind, line: name.sl + 1, end: n.el + 1 } : null;
  };
}

/**
 * What a node binds: the leaves whose names it declares, wherever it is. A local is no place to jump to, but the
 * line that declares one has nowhere nearer to go: the same name elsewhere is another thing.
 */
type Binding = (n: Node) => Node[];

const namedLeaves = (n: Node): Node[] => {
  const name = n.children.find((c) => c.field === "name" && NAME_LEAF.test(c.kind));
  return name ? [name] : [];
};

/** The one name a parameter binds, as a grammar without fields for it shapes the node: plain, with a default, `*args`, with a type. */
const parameterLeaf = (c: Node): Node[] => (c.children.length ? (namedLeaves(c)[0] ? namedLeaves(c) : c.children.filter((l) => NAME_LEAF.test(l.kind)).slice(0, 1)) : NAME_LEAF.test(c.kind) ? [c] : []);

/** A destructuring: its shorthand names, the aliases of its pairs, the names of an array. What a default takes its value from is a use. */
function patternLeaves(pattern: Node): Node[] {
  const out: Node[] = [];
  walk(pattern, (c) => {
    if (c.children.length) return;
    if (c.kind === "shorthand_property_identifier_pattern" || (c.kind === "identifier" && (c.parent?.kind === "array_pattern" || c.field === "value" || c.field === "left"))) out.push(c);
  });
  return out;
}

const JS_DECLARING = new Set(["function_declaration", "generator_function_declaration", "class_declaration", "abstract_class_declaration", "class", "function", "generator_function", "method_definition", "public_field_definition", "interface_declaration", "type_alias_declaration", "enum_declaration"]);

/** What a declarator's name binds: the name itself, or what a destructuring pattern in its place does. */
const boundBy = (name: Node | undefined): Node[] => (name ? (name.children.length ? patternLeaves(name) : NAME_LEAF.test(name.kind) ? [name] : []) : []);

/** JS and TS: a declaration's name, a parameter's, what a `const` of any depth binds, what a loop of a list and a catch bind. An import binds nothing: its name is declared where it comes from. */
const jsBinding: Binding = (n) => {
  if (n.kind === "variable_declarator") return boundBy(n.children.find((c) => c.field === "name"));
  if (n.kind === "required_parameter" || n.kind === "optional_parameter") return boundBy(n.children.find((c) => c.field === "pattern"));
  // `for (const item of items)`: the grammar gives the name no declarator
  if (n.kind === "for_in_statement") return boundBy(n.children.find((c) => c.field === "left"));
  if (n.kind === "catch_clause") return n.children.filter((c) => c.field === "parameter" && NAME_LEAF.test(c.kind));
  return JS_DECLARING.has(n.kind) ? namedLeaves(n) : [];
};

const PY_GIVEN = new Set(["assignment", "for_statement", "for_in_clause"]);

/** Python: a definition's name, a parameter's; a name given its value or passed (`x = 1`, `a = b = 2`, `for x in xs`), a walrus's (`x := …`), an alias's (`with … as f`, `except … as e`). */
const pythonBinding: Binding = (n) => {
  if (n.kind === "function_definition" || n.kind === "class_definition" || n.kind === "named_expression") return namedLeaves(n);
  if (n.kind === "parameters" || n.kind === "lambda_parameters") return n.children.flatMap(parameterLeaf);
  if (n.kind === "with_item" || n.kind === "except_clause") {
    const out: Node[] = [];
    walk(n, (c) => {
      if (c.kind === "as_pattern_target") out.push(...c.children.filter((l) => NAME_LEAF.test(l.kind)));
    });
    return out;
  }
  return PY_GIVEN.has(n.kind) ? n.children.filter((c) => c.field === "left" && NAME_LEAF.test(c.kind)) : [];
};

const KT_DECLARING = new Set(["function_declaration", "class_declaration", "object_declaration", "companion_object", "type_alias"]);

/** Kotlin: a declaration's name, a parameter's, a constructor parameter's, a catch's; `val x`, `var y`, `for (x in …)` and a lambda's `x ->` are each a variable_declaration, wherever it is. */
const kotlinBinding: Binding = (n) =>
  n.kind === "variable_declaration" || n.kind === "parameter" || n.kind === "class_parameter" || n.kind === "catch_block" || KT_DECLARING.has(n.kind) ? n.children.filter((c) => NAME_LEAF.test(c.kind)).slice(0, 1) : [];

/** The nodes inside which names are the function's own: a local or a parameter of it is not looked for further out. */
const JS_SCOPES = ["function_declaration", "generator_function_declaration", "method_definition", "function", "generator_function", "arrow_function", "async_arrow_function", "class_static_block"];
const JS_NAMED = ["function_declaration", "generator_function_declaration"];
const PY_SCOPES = ["function_definition", "class_definition", "lambda"];
const PY_NAMED = ["function_definition", "class_definition"];
const KT_SCOPES = ["function_declaration", "anonymous_function", "lambda_literal", "secondary_constructor"];
const KT_NAMED = ["function_declaration"];

const FUNCTION_VALUES = new Set(["arrow_function", "async_arrow_function", "function", "generator_function"]);

/** TypeScript, TSX and JavaScript: one grammar family, the same declarations. */
function jsRules(): Record<string, Rule> {
  const MODULE = ["program"];
  const CLASS = ["class_body"];
  const through = ["ERROR", "export_statement", "lexical_declaration", "variable_declarator"];
  return {
    function_declaration: named("function", MODULE, through),
    generator_function_declaration: named("function", MODULE, through),
    class_declaration: named("class", MODULE, through),
    abstract_class_declaration: named("class", MODULE, through),
    // a class expression named at the top of the file, or one the parser left in an error node there
    class: named("class", MODULE, through),
    method_definition: named("method", CLASS, []),
    public_field_definition: named("field", CLASS, []),
    interface_declaration: named("interface", MODULE, through),
    type_alias_declaration: named("type", MODULE, through),
    enum_declaration: named("enum", MODULE, through),
    variable_declarator: (n, t) => {
      if (!n.parent || !inScope(n.parent, MODULE, through)) return null;
      const name = n.children[0];
      // a destructuring pattern is not one name
      if (!name || name.kind !== "identifier") return null;
      const value = n.children.find((c) => c.field === "value");
      const kind: DefKind = value && FUNCTION_VALUES.has(value.kind) ? "function" : value?.kind === "class" ? "class" : "variable";
      return { name: t(name), kind, line: name.sl + 1, end: n.el + 1 };
    },
  };
}

function pythonRules(): Record<string, Rule> {
  const through = ["ERROR", "decorated_definition", "block"];
  return {
    function_definition: named("function", ["module", "class_definition"], through),
    class_definition: named("class", ["module"], through),
  };
}

function kotlinRules(): Record<string, Rule> {
  const scopes = ["source_file", "class_body", "class_declaration"];
  const through = ["ERROR", "primary_constructor"];
  return {
    function_declaration: first("simple_identifier", "function", scopes, through),
    class_declaration: first("type_identifier", "class", ["source_file"], through),
    object_declaration: first("simple_identifier", "object", scopes, through),
    companion_object: first("simple_identifier", "object", scopes, through),
    type_alias: first("type_identifier", "type", ["source_file"], through),
    class_parameter: first("simple_identifier", "property", ["primary_constructor"], []),
    property_declaration: (n, t) => {
      const declaration = n.children.find((c) => c.kind === "variable_declaration");
      const name = declaration?.children.find((c) => c.kind === "identifier" || c.kind === "simple_identifier");
      return name && inScope(n, scopes, through) ? { name: t(name), kind: "property", line: name.sl + 1, end: n.el + 1 } : null;
    },
  };
}

const unquote = (s: string) => s.replace(/^["'`]|["'`]$/g, "");

function jsImports(root: Node, t: Text): Imported[] {
  const out: Imported[] = [];
  walk(root, (n) => {
    if (n.kind === "import_statement") {
      const source = n.children.find((c) => c.field === "source");
      const clause = n.children.find((c) => c.kind === "import_clause");
      if (!source || !clause) return;
      const spec = unquote(t(source));
      walk(clause, (c) => {
        // `import { a, b as c }`: the name this file uses is the specifier's first identifier
        if (c.kind === "import_specifier") out.push({ name: t(c.children.find((x) => x.kind === "identifier") ?? c), spec });
      });
      // `import foo from "./x"`: the default binding is the clause's bare identifier
      const bare = clause.children.find((c) => c.kind === "identifier");
      if (bare) out.push({ name: t(bare), spec });
      return;
    }
    // `require("./x")`: whatever it returns, every name of that file may be in it
    if (n.kind === "call_expression" && n.children.some((c) => c.field === "function" && c.kind === "identifier" && t(c) === "require")) {
      const arg = n.children.find((c) => c.kind === "arguments")?.children.find((c) => c.kind === "string");
      if (arg) out.push({ name: null, spec: unquote(t(arg)) });
    }
  });
  return out;
}

function pythonImports(root: Node, t: Text): Imported[] {
  const out: Imported[] = [];
  walk(root, (n) => {
    if (n.kind === "import_statement") {
      // `import a.b.c`: the whole module, used through its first name; `import a.b as c` wraps the module in an alias
      const module = n.children.find((c) => c.kind === "dotted_name") ?? n.children.find((c) => c.kind === "aliased_import")?.children.find((c) => c.kind === "dotted_name");
      if (module) out.push({ name: null, spec: t(module) });
      return;
    }
    if (n.kind !== "import_from_statement") return;
    const module = n.children.find((c) => c.field === "module_name");
    if (!module) return;
    // a relative import keeps its dots: `from ..pkg import x` is `..pkg`
    const dots = module.kind === "relative_import" ? t(module.children.find((c) => c.kind === "import_prefix") ?? module) : "";
    const spec = dots + (module.kind === "relative_import" ? t(module.children.find((c) => c.kind === "dotted_name") ?? module) : t(module));
    for (const c of n.children) {
      if (c.field !== "name") continue;
      const alias = c.children.find((x) => x.field === "alias");
      out.push({ name: t(alias ?? c), spec, from: true });
    }
  });
  return out;
}

function kotlinImports(root: Node, t: Text): Imported[] {
  const out: Imported[] = [];
  walk(root, (n) => {
    if (n.kind !== "import_header") return;
    const path = n.children.find((c) => c.kind === "identifier");
    if (!path) return;
    const parts: string[] = [];
    walk(path, (c) => {
      if (c.kind === "simple_identifier") parts.push(t(c));
    });
    const spec = parts.join(".");
    if (n.children.some((c) => c.kind === "wildcard_import")) out.push({ name: null, spec });
    else {
      const alias = n.children.find((c) => c.kind === "import_alias");
      out.push({ name: alias ? t(alias.children[0] ?? alias) : parts[parts.length - 1] ?? "", spec });
    }
  });
  return out;
}

const join = posix.join;
const normalize = (p: string) => posix.normalize(p).replace(/^\.\//, "");

/** `dir` up `n` levels, as a path from the root (`""` is the root). */
function up(dir: string, n: number): string {
  const segs = dir ? dir.split("/") : [];
  for (let i = 0; i < n && segs.length; i++) segs.pop();
  return segs.join("/");
}

/** `./x` may be `x.ts`, `x.tsx`, `x.js` or a directory's `index`: the files there are, in that order. */
const jsFiles = (imp: Imported, from: string, files: ReadonlySet<string>): string[] => {
  const base = imp.spec.startsWith(".") ? normalize(join(posix.dirname(from), imp.spec)) : imp.spec;
  return [base, base + ".ts", base + ".tsx", base + ".js", base + ".jsx", base + ".mjs", base + ".cjs", base + ".d.ts", base + "/index.ts", base + "/index.tsx", base + "/index.js"]
    .filter((f) => files.has(f))
    .slice(0, 2);
};

function pythonFiles(imp: Imported, from: string, files: ReadonlySet<string>): string[] {
  const dots = (imp.spec.match(/^\.+/)?.[0] ?? "").length;
  const module = imp.spec.slice(dots).replace(/\./g, "/");
  // `from . import x` counts from the file's directory; a plain import from the root of the tree, or `src/`
  const bases = dots ? [join(up(posix.dirname(from), dots - 1), module)] : ["", "src", posix.dirname(from)].map((r) => normalize(join(r, module)));
  const out: string[] = [];
  const add = (...parts: string[]) => {
    const f = normalize(parts.filter(Boolean).join("/"));
    if (f && !out.includes(f) && files.has(f)) out.push(f);
  };
  for (const b of new Set(bases)) {
    add(b + ".py");
    add(b, "__init__.py");
    if (imp.from && imp.name) {
      add(b, imp.name + ".py");
      add(b, imp.name, "__init__.py");
    }
  }
  return out;
}

function kotlinFiles(imp: Imported, _from: string, files: ReadonlySet<string>): string[] {
  const segs = imp.spec.split(".");
  const star = segs[segs.length - 1] === "*";
  const rest = star ? segs.slice(0, -1) : segs;
  // as the files of the tree are named: from its root, without a slash in front
  const under = (rest.slice(0, -1).join("/") + "/").replace(/^\/$/, "");
  // `import a.b.C`: the class in a file of its name; `import a.b.C.f`: f is in C's file, or a.b is a function's
  const own = (name: string | undefined) => (name ? [`${under}${name}.kt`, `${under}${name}.kts`] : []);
  const suffixes = star ? null : own(rest[rest.length - 1]);
  const second = star || rest.length < 2 ? null : own(rest[rest.length - 2]);
  const all = [...files].filter((f) => /\.kts?$/.test(f));
  const matching = (wanted: string[] | null) => (wanted ? all.filter((f) => wanted.some((w) => f.endsWith(w))) : all.filter((f) => f.startsWith(under)));
  return (matching(suffixes).length || !second ? matching(suffixes) : matching(second)).slice(0, 30);
}

export interface Lang {
  /** The grammar's name: the file looked for and the name the CLI is given. */
  id: string;
  title: string;
  extensions: string[];
  /** For `git grep`: the files of the language. */
  globs: string[];
  rules: Record<string, Rule>;
  /** Leaves that are names on a line. */
  names: RegExp;
  /** A leaf that is not asked about: one that names a place rather than a value (the key of an object, a parameter, a label), or a name every file has. */
  place?(n: Node, t: Text): boolean;
  /** What a node binds: the leaves whose names it declares, at any depth. */
  binding(n: Node): Node[];
  /** The nodes inside which names are a function's own: a local or a parameter of it is not looked for further out. */
  scopes: string[];
  /** Of those, the ones declared by a name in the scope around them: a function defined inside another is a name of the outer one. */
  named: string[];
  /** A file of the language that parses, to try a grammar with. */
  probe: string;
  imports(root: Node, t: Text): Imported[];
  /** The files of the tree that an import may name, the likeliest first. */
  files(imp: Imported, from: string, tree: ReadonlySet<string>): string[];
}

const JS = jsRules();

/** The leaves of JS and TS that are names; a shorthand one (`{ y }`) is a use of the variable. */
const NAMES_JS = /^(identifier|property_identifier|shorthand_property_identifier|shorthand_property_identifier_pattern|type_identifier|private_property_identifier)$/;

/** Names no file of a tree declares: the ones its runtime gives every file. */
const BUILTINS = {
  js: "Math JSON Object Array String Number Boolean Promise Symbol Error Date Map Set WeakMap WeakSet console window document globalThis process require undefined NaN Infinity setTimeout setInterval clearTimeout clearInterval fetch URL Buffer constructor",
  python: "self cls print len range super isinstance str int float bool list dict set tuple enumerate zip map filter min max sum abs type object Exception",
  kotlin: "String Int Long Short Byte Float Double Boolean Char Unit Any Nothing Array List Map Set MutableList MutableMap MutableSet Pair Triple",
};
const words = (s: string) => new Set(s.split(" "));
const BUILTIN_JS = words(BUILTINS.js);
const BUILTIN_PY = words(BUILTINS.python);
const BUILTIN_KT = words(BUILTINS.kotlin);

/** The ancestor of `n` of a kind, up to the root. */
function under(n: Node, kind: string): Node | null {
  for (let p: Node | null = n.parent; p; p = p.parent) if (p.kind === kind) return p;
  return null;
}

/** JS and TS: the key of a pair, a parameter, the name a catch or a destructuring binds; in TSX a tag and an attribute. */
const jsPlace = (n: Node, t: Text): boolean =>
  n.field === "key" ||
  n.field === "pattern" ||
  BUILTIN_JS.has(t(n)) ||
  (n.field === "name" && (n.parent?.kind === "jsx_opening_element" || n.parent?.kind === "jsx_closing_element" || n.parent?.kind === "jsx_self_closing_element")) ||
  n.parent?.kind === "jsx_attribute";
/** Python: the key of a pair, a keyword argument's name, a parameter; on an import line, the module and a plain import. */
const pythonPlace = (n: Node, t: Text): boolean =>
  n.field === "key" ||
  BUILTIN_PY.has(t(n)) ||
  (n.field === "name" && (n.parent?.kind === "keyword_argument" || n.parent?.kind === "default_parameter")) ||
  n.parent?.kind === "parameters" ||
  under(n, "import_statement") !== null ||
  under(n, "import_from_statement")?.children.some((c) => c.field === "module_name" && (c === n || has(c, n))) === true;
/** Whether `n` is `root` or under it. */
function has(root: Node, n: Node): boolean {
  for (let p: Node | null = n; p; p = p.parent) if (p === root) return true;
  return false;
}

/** Kotlin names nothing by fields: the name is the first child of a parameter, of a plain constructor parameter, or of a named argument. */
const kotlinPlace = (n: Node, t: Text): boolean => {
  // `package app`: the name is an identifier inside the header
  if ((n.kind === "type_identifier" && BUILTIN_KT.has(t(n))) || n.parent?.parent?.kind === "package_header") return true;
  // an import line names one thing to follow, the last of its path; a star import names none
  const header = under(n, "import_header");
  if (header) {
    const path = header.children.find((c) => c.kind === "identifier");
    const names = path?.children.filter((c) => c.kind === "simple_identifier") ?? [];
    return header.children.some((c) => c.kind === "wildcard_import") || n !== names[names.length - 1];
  }
  const p = n.parent;
  return !!p && p.children[0] === n && (p.kind === "parameter" || p.kind === "class_parameter" || p.kind === "type_parameter" || (p.kind === "value_argument" && p.children.length > 1));
};

export const LANGS: readonly Lang[] = [
  {
    id: "typescript",
    title: "TypeScript",
    extensions: [".ts", ".mts", ".cts"],
    globs: ["*.ts", "*.mts", "*.cts"],
    rules: JS,
    names: NAMES_JS,
    place: jsPlace,
    binding: jsBinding,
    scopes: JS_SCOPES,
    named: JS_NAMED,
    probe: "const answer = 42;\n",
    imports: jsImports,
    files: jsFiles,
  },
  {
    id: "tsx",
    title: "TSX",
    extensions: [".tsx"],
    globs: ["*.tsx"],
    rules: JS,
    names: NAMES_JS,
    place: jsPlace,
    binding: jsBinding,
    scopes: JS_SCOPES,
    named: JS_NAMED,
    probe: "const view = <a />;\n",
    imports: jsImports,
    files: jsFiles,
  },
  {
    id: "javascript",
    title: "JavaScript",
    extensions: [".js", ".jsx", ".mjs", ".cjs"],
    globs: ["*.js", "*.jsx", "*.mjs", "*.cjs"],
    rules: JS,
    names: NAMES_JS,
    place: jsPlace,
    binding: jsBinding,
    scopes: JS_SCOPES,
    named: JS_NAMED,
    probe: "const answer = 42;\n",
    imports: jsImports,
    files: jsFiles,
  },
  {
    id: "python",
    title: "Python",
    extensions: [".py", ".pyi"],
    globs: ["*.py", "*.pyi"],
    rules: pythonRules(),
    names: /^identifier$/,
    place: pythonPlace,
    binding: pythonBinding,
    scopes: PY_SCOPES,
    named: PY_NAMED,
    probe: "answer = 42\n",
    imports: pythonImports,
    files: pythonFiles,
  },
  {
    id: "kotlin",
    title: "Kotlin",
    extensions: [".kt", ".kts"],
    globs: ["*.kt", "*.kts"],
    rules: kotlinRules(),
    names: /^(simple_identifier|type_identifier)$/,
    place: kotlinPlace,
    binding: kotlinBinding,
    scopes: KT_SCOPES,
    named: KT_NAMED,
    probe: "val answer = 42\n",
    imports: kotlinImports,
    files: kotlinFiles,
  },
];

/** Languages stet names without having rules for, so that a lookup in them says which one it is. */
export const KNOWN: readonly { extension: string; title: string; grammar: string }[] = [
  { extension: ".java", title: "Java", grammar: "java" },
  { extension: ".rb", title: "Ruby", grammar: "ruby" },
  { extension: ".go", title: "Go", grammar: "go" },
  { extension: ".rs", title: "Rust", grammar: "rust" },
  { extension: ".lua", title: "Lua", grammar: "lua" },
  { extension: ".php", title: "PHP", grammar: "php" },
  { extension: ".swift", title: "Swift", grammar: "swift" },
  { extension: ".cs", title: "C#", grammar: "c_sharp" },
  { extension: ".scala", title: "Scala", grammar: "scala" },
  { extension: ".dart", title: "Dart", grammar: "dart" },
  { extension: ".c", title: "C", grammar: "c" },
  { extension: ".h", title: "C", grammar: "c" },
  { extension: ".cpp", title: "C++", grammar: "cpp" },
  { extension: ".cc", title: "C++", grammar: "cpp" },
  { extension: ".hpp", title: "C++", grammar: "cpp" },
  { extension: ".sh", title: "Shell", grammar: "bash" },
  { extension: ".zig", title: "Zig", grammar: "zig" },
  { extension: ".ex", title: "Elixir", grammar: "elixir" },
  { extension: ".r", title: "R", grammar: "r" },
  { extension: ".vue", title: "Vue", grammar: "vue" },
];

/** The names a line binds: what it declares at any depth, a local too. */
export function boundOnLine(root: Node, lang: Lang, line: number, t: Text): Set<string> {
  const out = new Set<string>();
  walk(root, (n) => {
    for (const leaf of lang.binding(n)) if (leaf.sl === line - 1) out.add(t(leaf));
  });
  return out;
}

/** The leaf at a place of the file; with no column, the first on the line that spells the name. */
function leafAt(root: Node, line: number, col: number, name: string, t: Text): Node | null {
  let hit: Node | null = null;
  walk(root, (n) => {
    if (!hit && !n.children.length && n.sl === line - 1 && (col < 0 ? t(n) === name : n.sc === col)) hit = n;
  });
  return hit;
}

/** The leaf by which the scope `s` binds `name` in what is its own: the scope's own name is not one of them, and neither is what a function inside it binds, but for the name it is declared by there. */
function bindOf(s: Node, n: Node, lang: Lang, name: string, t: Text): Node | null {
  if (n !== s) {
    if (lang.scopes.includes(n.kind)) {
      if (!lang.named.includes(n.kind)) return null;
      return lang.binding(n).find((leaf) => t(leaf) === name) ?? null;
    }
    for (const leaf of lang.binding(n)) if (t(leaf) === name) return leaf;
  }
  for (const c of n.children) {
    const hit = bindOf(s, c, lang, name, t);
    if (hit) return hit;
  }
  return null;
}

/**
 * Whether the name at `col` of `line` is a local: the line of this file where the function around that place binds
 * it, as its parameter or in what it declares, the innermost function first. Null for a name that comes from further
 * out: those are looked for where the file declares things, then through its imports, then in the tree, where the
 * same name would be another thing.
 */
export function localOf(root: Node, lang: Lang, line: number, col: number, name: string, t: Text): number | null {
  const leaf = leafAt(root, line, col, name, t);
  if (!leaf) return null;
  for (let s = leaf.parent; s; s = s.parent) {
    if (!lang.scopes.includes(s.kind)) continue;
    const hit = bindOf(s, s, lang, name, t);
    if (hit) return hit.sl + 1;
  }
  return null;
}

export interface Language {
  lang: Lang | null;
  /** The language a ruleless extension belongs to, when stet knows it. */
  known: { title: string; grammar: string } | null;
  extension: string;
}

/** What stet knows about a file from its name. */
export function languageOf(path: string): Language {
  const extension = path.slice(path.lastIndexOf("/") + 1).includes(".") ? path.slice(path.lastIndexOf(".")).toLowerCase() : "";
  const lang = LANGS.find((l) => l.extensions.includes(extension)) ?? null;
  const known = lang ? null : (KNOWN.find((k) => k.extension === extension) ?? null);
  return { lang, known, extension };
}

/** The declarations of a file. */
export function definitions(root: Node, lang: Lang, t: Text): Def[] {
  const out: Def[] = [];
  walk(root, (n) => {
    const rule = lang.rules[n.kind];
    if (!rule) return;
    const d = rule(n, t);
    if (d) out.push(d);
  });
  return out;
}

/** The names on a line, as text and byte column, each once, left to right. */
export function namesOnLine(root: Node, lang: Lang, line: number, t: Text): { name: string; col: number }[] {
  const out: { name: string; col: number }[] = [];
  const seen = new Set<string>();
  walk(root, (n) => {
    if (n.children.length || n.sl !== line - 1 || !lang.names.test(n.kind) || lang.place?.(n, t)) return;
    const name = t(n);
    if (!name || seen.has(name)) return;
    seen.add(name);
    out.push({ name, col: n.sc });
  });
  return out;
}
