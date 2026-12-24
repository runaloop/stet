import { expect } from "bun:test";
import { forModule } from "../../test/helpers/modules.ts";
import { fixture, sample, sampleName } from "./stub/tool.ts";
import { KNOWN, LANGS, boundOnLine, definitions, languageOf, localOf, namesOnLine, type Lang } from "./langs.ts";
import { lineStarts, readTree, textOf, type Node } from "./sexpr.ts";

const { describe, test } = forModule("nav");

/** A sample read as the engine reads it: its bytes, its language, the tree the real CLI printed. */
function read(name: string): { bytes: Uint8Array; lang: Lang; root: Node; text: (n: Node) => string } {
  const bytes = sample(name);
  const lang = languageOf(sampleName(name)).lang!;
  const tree = readTree(fixture(`${name}.tree`), lineStarts(bytes));
  return { bytes, lang, root: tree.root!, text: (n) => textOf(bytes, n) };
}
const defs = (name: string) => definitions(read(name).root, read(name).lang, read(name).text).map((d) => `${d.name} ${d.kind} ${d.line}${d.end > d.line ? `-${d.end}` : ""}`);
const names = (name: string, line: number) => {
  const { root, lang, text } = read(name);
  return namesOnLine(root, lang, line, text).map((n) => `${n.name}@${n.col}`);
};
const imports = (name: string) => {
  const { root, lang, text } = read(name);
  return lang.imports(root, text).map((i) => `${i.name ?? "*"}<-${i.spec}${i.from ? " from" : ""}`);
};

describe("the language of a file", () => {
  test("by its name, whatever the case; one stet knows without rules; one it does not know", () => {
    expect(languageOf("a/B.TS")).toMatchObject({ lang: { id: "typescript", title: "TypeScript" }, known: null });
    expect(languageOf("c/d.tsx").lang?.id).toBe("tsx");
    expect(languageOf("e.jsx").lang?.id).toBe("javascript");
    expect(languageOf("f.mjs").lang?.id).toBe("javascript");
    expect(languageOf("g.pyi").lang?.id).toBe("python");
    expect(languageOf("h.kts").lang?.id).toBe("kotlin");
    expect(languageOf("i.go")).toMatchObject({ lang: null, known: { title: "Go", grammar: "go" }, extension: ".go" });
    expect(languageOf("j.md")).toMatchObject({ lang: null, known: null, extension: ".md" });
    expect(languageOf("no-extension")).toMatchObject({ extension: "" });
    // every ruleless language names a grammar; every language with rules its probe and its files
    expect(KNOWN.every((k) => k.grammar && k.title)).toBe(true);
    expect(LANGS.map((l) => l.id)).toEqual(["typescript", "tsx", "javascript", "python", "kotlin"]);
    expect(LANGS.map((l) => l.probe)).toEqual(["const answer = 42;\n", "const view = <a />;\n", "const answer = 42;\n", "answer = 42\n", "val answer = 42\n"]);
  });
});

describe("what a file declares", () => {
  test("TypeScript: functions, classes with their members, interfaces, types, enums, top-level constants", () => {
    expect(defs("ts-util")).toEqual([
      "Point interface 2-5",
      "Pair type 7",
      "ORIGIN variable 9",
      "helper function 11-13",
      "twice function 15",
      "Box class 17-25",
      "at field 18",
      "constructor method 19-21",
      "area method 22-24",
      "Mode enum 27",
      "distance function 29-31",
      "localScope function 33-39",
    ]);
  });

  test("what a function declares for itself is no place to jump to", () => {
    // `inner` and `nested` are declared in localScope's body: following them by name finds nothing, as it should
    expect(defs("ts-util").filter((d) => /^(inner|nested) /.test(d))).toEqual([]);
  });

  test("a file that does not parse whole: what the parser still saw is declared", () => {
    expect(defs("ts-broken")).toEqual(["After class 6-10", "size method 7-9"]);
  });

  test("TSX, JavaScript, Python and Kotlin", () => {
    expect(defs("tsx-view")).toEqual(["Props type 2", "Hello function 4-6"]);
    expect(defs("js-format")).toEqual(["format function 2-4", "Frame class 6-11", "area method 8-10"]);
    expect(defs("py-geometry")).toEqual(["scale function 2-3", "area function 6-7", "Shape class 10-16", "__init__ function 11-13", "area function 15-16"]);
    expect(defs("kt-main")).toEqual(["Greeter class 8-10", "name property 8", "greet function 9", "all property 13", "build function 16", "Service class 18-20", "greeter property 18", "run function 19"]);
  });
});

describe("the names on a line", () => {
  test("left to right, each once, with its byte column", () => {
    expect(names("ts-util", 15)).toEqual(["twice@13", "helper@44", "n@51"]);
    expect(names("ts-app", 2)).toEqual(["distance@7", "Box@19", "helper@24", "Mode@32", "ORIGIN@38", "Pair@51"]);
    expect(names("py-shapes", 8)).toEqual(["area@19", "w@24", "h@27", "perimeter@42", "floor@66", "geometry@86", "scale@95"]);
  });

  test("not the keys of an object, parameters, labels, or the names every file has", () => {
    // `const d = distance(ORIGIN, { x: twice, y: 1 });`: x and y are keys
    expect(names("ts-app", 8)).toEqual(["d@8", "distance@12", "ORIGIN@21", "twice@34"]);
    // `return Math.abs(other.x - this.at.x) * Math.abs(other.y - this.at.y);`: Math and this are everyone's, x and y keys
    expect(names("ts-util", 23)).toEqual(["abs@16", "other@20", "x@26", "at@35", "y@58"]);
    // the parameter `label` of main is not asked about on its line; the label it is used for is
    expect(names("ts-app", 5)).toEqual(["main@16"]);
    expect(names("ts-app", 9)).toEqual(["format@9", "label@19", "Mode@28", "Fast@33", "d@42", "box@47", "area@51"]);
    // TSX: neither the tag nor its attribute
    expect(names("tsx-view", 5)).toEqual(["name@23"]);
    // Kotlin: not `package app`, not String, not a parameter
    expect(names("kt-main", 2)).toEqual([]);
    expect(names("kt-main", 16)).toEqual(["build@4", "Greeter@25", "name@43"]);
    // Python: not self
    expect(names("py-geometry", 12)).toEqual(["w@13"]);
    // an import line names what it brings in, not the path it comes along
    expect(names("kt-main", 4)).toEqual(["Helper@16"]);
    expect(names("kt-main", 5)).toEqual([]);
    expect(names("kt-main", 6)).toEqual(["abs@19"]);
    expect(names("py-shapes", 2)).toEqual(["floor@17"]);
    expect(names("py-shapes", 3)).toEqual([]);
    expect(names("py-shapes", 4)).toEqual(["area@25", "perimeter@31"]);
    // a blank line, and a line beyond the file
    expect(names("ts-app", 4)).toEqual([]);
    expect(names("ts-app", 99)).toEqual([]);
  });
});

describe("the names a line binds", () => {
  const bound = (name: string, line: number) => {
    const { root, lang, text } = read(name);
    return [...boundOnLine(root, lang, line, text)];
  };

  test("a declaration of the file and a local alike: what the line declares is declared there, wherever a function's body it is in", () => {
    expect(bound("ts-util", 11)).toEqual(["helper", "n"]);
    expect(bound("ts-util", 2)).toEqual(["Point"]);
    expect(bound("kt-main", 8)).toEqual(["Greeter", "name"]);
    expect(bound("kt-main", 13)).toEqual(["all"]);
    // the parameters of `outer(n: number, items: number[])` are bound on its line too
    expect(bound("ts-locals", 5)).toEqual(["outer", "n", "items"]);
    expect(bound("py-locals", 5)).toEqual(["outer", "items", "path"]);
    expect(bound("ts-locals", 6)).toEqual(["twice"]);
    // a `let` of two declarators: each on the line it is on
    expect(bound("ts-locals", 7)).toEqual(["sum"]);
    expect(bound("ts-locals", 8)).toEqual(["more"]);
    expect(bound("py-locals", 6)).toEqual(["total"]);
    expect(bound("py-locals", 7)).toEqual(["a", "b"]);
    expect(bound("kt-locals", 5)).toEqual(["local"]);
  });

  test("a catch, a loop, a `with`, an `except`, a walrus; a parameter where the grammar names it by its node", () => {
    expect(bound("ts-locals", 9)).toEqual(["item"]);
    expect(bound("ts-locals", 12)).toEqual(["err"]);
    expect(bound("py-locals", 8)).toEqual(["item"]);
    // `count = sum(1 for x in items if (seen := x))`: three names on one line
    expect(bound("py-locals", 10)).toEqual(["count", "x", "seen"]);
    expect(bound("py-locals", 11)).toEqual(["f"]);
    expect(bound("py-locals", 15)).toEqual(["err"]);
    expect(bound("kt-locals", 7)).toEqual(["item"]);
    // a lambda's parameter
    expect(bound("kt-locals", 10)).toEqual(["s"]);
    expect(bound("kt-locals", 15)).toEqual(["e"]);
    // Kotlin's parameters: `fun outer(items: List<String>)`
    expect(bound("kt-locals", 4)).toEqual(["outer", "items"]);
  });

  test("a destructuring: its names and aliases, not what a default takes its value from", () => {
    // `const { a, b: c, d = fallback } = obj;` and `const [e, f = g] = arr;`
    expect(bound("ts-locals", 15)).toEqual(["a", "c", "d"]);
    expect(bound("ts-locals", 16)).toEqual(["e", "f"]);
    expect(bound("kt-locals", 11)).toEqual(["q", "r"]);
  });

  test("not what the line only uses: a value given to a name there already, an import, a blank line", () => {
    // `sum = load(sum);` names no new thing, `total += item` neither
    expect(bound("ts-locals", 11)).toEqual([]);
    expect(bound("py-locals", 9)).toEqual([]);
    // an import's name is declared where it comes from
    expect(bound("ts-locals", 2)).toEqual([]);
    expect(bound("py-locals", 2)).toEqual([]);
    expect(bound("kt-locals", 3)).toEqual([]);
    expect(bound("ts-locals", 99)).toEqual([]);
  });
});

describe("a name that is the function's own", () => {
  /** Where the function around the line declares the name: a line of the file, or null. */
  const local = (name: string, line: number, word: string) => {
    const { root, lang, text } = read(name);
    const at = namesOnLine(root, lang, line, text).find((n) => n.name === word);
    return at ? localOf(root, lang, line, at.col, word, text) : "<not a name on the line>";
  };

  test("a local or a parameter of the function around the line: the line it is declared on", () => {
    // `return sum + more + a + c + d + e + f;` at the end of outer
    expect(local("ts-locals", 17, "sum")).toBe(7);
    expect(local("ts-locals", 17, "more")).toBe(8);
    expect(local("ts-locals", 17, "a")).toBe(15);
    expect(local("ts-locals", 17, "c")).toBe(15);
    expect(local("ts-locals", 17, "e")).toBe(16);
    // what a loop and a catch bind
    expect(local("ts-locals", 9, "item")).toBe(9);
    expect(local("ts-locals", 13, "err")).toBe(12);
    // a parameter
    expect(local("ts-locals", 6, "n")).toBe(5);
    expect(local("ts-locals", 9, "items")).toBe(5);
    expect(local("py-locals", 21, "total")).toBe(6);
    expect(local("py-locals", 21, "a")).toBe(7);
    expect(local("py-locals", 21, "seen")).toBe(10);
    expect(local("py-locals", 12, "f")).toBe(11);
    expect(local("py-locals", 10, "items")).toBe(5);
    expect(local("kt-locals", 18, "count")).toBe(6);
    expect(local("kt-locals", 18, "q")).toBe(11);
    // `val local = items.size` and `fun nested() = local`
    expect(local("kt-locals", 5, "items")).toBe(4);
    expect(local("kt-locals", 12, "local")).toBe(5);
  });

  test("the innermost function first: its own parameter, then what the one around it declares", () => {
    // inside `def inner(k)`: k is inner's, and helper is nobody's local there
    expect(local("py-locals", 19, "k")).toBe(18);
    expect(local("py-locals", 19, "helper")).toBeNull();
    // a function nested in outer declares nested: to outer it is a name of its own
    expect(local("kt-locals", 18, "nested")).toBe(12);
  });

  test("a name from further out is nobody's local: a line outside every function, an import, a builtin; a function's own name is not one of its locals", () => {
    expect(local("ts-locals", 2, "helper")).toBeNull();
    expect(local("ts-locals", 6, "helper")).toBeNull();
    // the arrow of util.ts's `twice`: its parameter is its own, and helper comes from the import
    expect(local("ts-util", 15, "n")).toBe(15);
    expect(local("ts-util", 15, "helper")).toBeNull();
    // a method of a class
    expect(local("ts-util", 23, "other")).toBe(22);
    expect(local("ts-util", 23, "at")).toBeNull();
    expect(local("kt-locals", 14, "x")).toBeNull();
  });
});

describe("what a file imports, and the files that may be meant", () => {
  test("JS and TS: each specifier, the default binding, with the file as written", () => {
    const { lang } = read("ts-app");
    expect(imports("ts-app")).toEqual(["Box<-./util.ts", "helper<-./util.ts", "Mode<-./util.ts", "ORIGIN<-./util.ts", "Pair<-./util.ts", "distance<-./util.ts", "format<-../lib/format.js"]);
    const files = new Set(["src/util.ts", "src/util.tsx", "lib/format.js", "lib/format.ts", "lib/x/index.ts", "lib/x.ts", "other.ts"]);
    const js = (spec: string, name: string | null = null, from = "src/app.ts") => lang.files({ name, spec }, from, files);
    expect(js("./util.ts")).toEqual(["src/util.ts"]);
    // a specifier without its extension may be any of these; two are kept, the likeliest first
    expect(js("../lib/format")).toEqual(["lib/format.ts", "lib/format.js"]);
    expect(js("../lib/x")).toEqual(["lib/x.ts", "lib/x/index.ts"]);
    expect(js("./util")).toEqual(["src/util.ts", "src/util.tsx"]);
    expect(js("./nope")).toEqual([]);
    expect(js("react")).toEqual([]);
  });

  test("Python: from … import, a plain import, a relative one", () => {
    const { lang } = read("py-shapes");
    expect(imports("py-shapes")).toEqual(["floor<-math from", "*<-lib.geometry", "area<-lib.geometry from", "perimeter<-lib.geometry from"]);
    const files = new Set(["lib/geometry.py", "lib/shapes.py", "pkg/mod.py", "pkg/__init__.py", "pkg/x.py", "src/pkg/mod.py"]);
    const py = (spec: string, name: string | null, from: boolean, file = "lib/shapes.py") => lang.files({ name, spec, ...(from ? { from: true } : {}) }, file, files);
    expect(py("lib.geometry", "area", true)).toEqual(["lib/geometry.py"]);
    expect(py("math", "floor", true)).toEqual([]);
    // a plain import of a module is its file, where the names used through it are
    expect(py("lib.geometry", null, false)).toEqual(["lib/geometry.py"]);
    // a relative import counts from the file's package: one dot is it, two its parent
    expect(py(".mod", "x", true, "pkg/a.py")).toEqual(["pkg/mod.py"]);
    expect(py("..mod", "x", true, "pkg/sub/a.py")).toEqual(["pkg/mod.py"]);
    expect(py("...mod", "x", true, "pkg/sub/a.py")).toEqual([]);
    expect(py("pkg.mod", "x", true, "src/other.py")).toEqual(["pkg/mod.py", "src/pkg/mod.py"]);
    // `from pkg import x`: the package's own file, where x may be defined, and x as a module of it
    expect(py("pkg", "x", true, "src/other.py")).toEqual(["pkg/__init__.py", "pkg/x.py"]);
  });

  test("Kotlin: the package path is the file's, the class a file of its name", () => {
    const { lang } = read("kt-main");
    expect(imports("kt-main")).toEqual(["Helper<-app.util.Helper", "*<-app.util", "absolute<-kotlin.math.abs"]);
    const files = new Set(["app/Main.kt", "app/Service.kt", "app/util/Helper.kt", "other.kt"]);
    const kt = (spec: string, name: string | null) => lang.files({ name, spec }, "app/Main.kt", files);
    expect(kt("app.Service", "Service")).toEqual(["app/Service.kt"]);
    expect(kt("app.util.Helper", "Helper")).toEqual(["app/util/Helper.kt"]);
    // a star import is every file under the package's path
    expect(kt("app.util.*", null)).toEqual(["app/Main.kt", "app/Service.kt", "app/util/Helper.kt"]);
    expect(kt("app.Nothing", "Nothing")).toEqual([]);
  });
});
