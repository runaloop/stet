import { notFound } from "../../src/core/context.ts";
import { gitRun, listFiles, readBlobAt } from "../../src/core/git.ts";
import { GRAMMAR_LIB, type Engine, type Parsed } from "./engine.ts";
import { KNOWN, LANGS, boundOnLine, definitions, languageOf, localOf, namesOnLine, type Def, type Imported, type Lang } from "./langs.ts";
import { NavProblem, describe, type Parts } from "./problems.ts";
import { textOf, type Node } from "./sexpr.ts";
import type { DefsDto, DefsInput, Target, Word } from "./types.ts";

export type { DefsDto, DefsInput, Target, Word };

export interface NavDeps {
  engine: Engine;
  cwd: string;
}

export const MAX_TARGETS = 20;
/** Files read to confirm candidates of the whole tree. */
export const MAX_FILES = 30;
/** Names of one line that are asked about, left to right. */
export const MAX_LINE_WORDS = 8;

const short = (sha: string) => sha.slice(0, 10);

const byPlace = (a: Target, b: Target) => a.path.localeCompare(b.path) || a.line - b.line;

/** What the hints of a problem are made of, besides what its own place knows. */
export function partsOf(engine: Engine, extra: Parts = {}): Parts {
  return {
    tool: engine.tool() ?? engine.asked,
    lib: GRAMMAR_LIB,
    dirs: engine.dirs().map((d) => d.path).join(", "),
    nvimDir: engine.nvimDirectory(),
    ownDir: engine.ownDirectory(),
    rules: LANGS.map((l) => l.title).join(", "),
    known: KNOWN.map((k) => k.extension).join(" "),
    ...extra,
  };
}

/** One lookup in one tree: the files read for it, once each. */
class Look {
  private readonly read = new Map<string, Promise<Parsed | null>>();
  private list: Promise<Set<string>> | null = null;

  constructor(
    private readonly deps: NavDeps,
    private readonly lang: Lang,
    private readonly sha: string,
  ) {}

  files(): Promise<ReadonlySet<string>> {
    return (this.list ??= listFiles(this.deps.cwd, this.sha).then((paths) => new Set(paths)));
  }

  /**
   * The tree of a file of the tree at this version. Null for one that is not there, is not text, or could not be
   * parsed: a candidate that cannot be read is no answer. The file asked about itself is required, and says why not.
   */
  file(path: string, required = false): Promise<Parsed | null> {
    let p = this.read.get(path);
    if (!p) {
      p = (async () => {
        const blob = await readBlobAt(this.deps.cwd, this.sha, path);
        if (!blob) {
          if (required) throw notFound(`text file '${path}' at ${short(this.sha)}`);
          return null;
        }
        if (blob.binary) {
          if (required) throw new NavProblem("not_text", { path });
          return null;
        }
        return await this.deps.engine.parse(this.deps.engine.grammar(this.lang.id)!, this.lang.id, blob.id, path, blob.bytes);
      })().catch((e: unknown) => {
        if (required) throw e;
        return null;
      });
      this.read.set(path, p);
    }
    return p;
  }

  /** The declarations of `name` in these files, sorted by place; null where there are none. */
  private async inFiles(paths: readonly string[], name: string, via: Target["via"]): Promise<Target[] | null> {
    const read = await Promise.all(paths.slice(0, MAX_FILES).map((p) => this.file(p)));
    const out: Target[] = [];
    read.forEach((tree, i) => {
      if (!tree?.tree.root) return;
      for (const d of definitions(tree.tree.root, this.lang, (n: Node) => textOf(tree.bytes, n))) {
        if (d.name === name) out.push({ path: paths[i]!, line: d.line, end: d.end, kind: d.kind, name, via });
      }
    });
    return out.length ? out.sort(byPlace) : null;
  }

  /** The files the open file imports `name` from, each resolved as the language resolves it. */
  private async throughImports(imported: readonly Imported[], from: string, name: string): Promise<Target[] | null> {
    const files = await this.files();
    const candidates = new Set<string>();
    for (const i of imported) {
      if (i.name !== null && i.name !== name) continue;
      for (const f of this.lang.files(i, from, files)) if (f !== from) candidates.add(f);
    }
    return this.inFiles([...candidates], name, "import");
  }

  /** The whole tree: `git grep` names the files with the whole word, parsing says which have a declaration. */
  private async overTree(from: string, name: string): Promise<Target[] | null> {
    const r = await gitRun(["grep", "-w", "-l", "-F", "-e", name, this.sha, "--", ...this.lang.globs], { cwd: this.deps.cwd });
    if (r.code !== 0 && r.code !== 1) return null;
    // the open file's directory first: a name is likelier to be defined near its use
    const dir = from.slice(0, from.lastIndexOf("/") + 1);
    const near = (f: string) => {
      let n = 0;
      while (n < dir.length && f[n] === dir[n]) n++;
      return n;
    };
    // a tree is asked, so every line it prints starts with the revision and a colon
    const files = new TextDecoder()
      .decode(r.stdout)
      .split("\n")
      .map((f) => (f.startsWith(`${this.sha}:`) ? f.slice(this.sha.length + 1) : f))
      .filter((f) => f && f !== from)
      .sort((a, b) => near(b) - near(a) || a.localeCompare(b));
    return this.inFiles(files, name, "tree");
  }

  /**
   * Where `name` at `col` of `line` in `from` is declared: in the file, else through its imports, else in the tree.
   * `bound`: what the line itself binds, a local included. `localLine`: where the function around the line binds the
   * name, when it does.
   */
  async where(from: string, line: number, name: string, col: number, own: readonly Def[], imported: readonly Imported[], bound: ReadonlySet<string>, localLine: number | null): Promise<Word> {
    // the line declares the name itself, at the top of the file or in a function's body: there is nowhere nearer to
    // go, and the same name elsewhere is another thing
    if (bound.has(name) || own.some((d) => d.name === name && d.line === line)) return { name, col, here: true, targets: [], truncated: false };
    // a local or a parameter of the function around the line: a use of it has nowhere to go either
    if (localLine !== null) return { name, col, here: false, local: localLine, targets: [], truncated: false };
    const inFile: Target[] = own.flatMap((d) => (d.name === name ? [{ path: from, line: d.line, end: d.end, kind: d.kind, name, via: "file" as const }] : []));
    const found = inFile.length ? inFile.sort(byPlace) : ((await this.throughImports(imported, from, name)) ?? (await this.overTree(from, name)) ?? []);
    return { name, col, here: false, targets: found.slice(0, MAX_TARGETS), truncated: found.length > MAX_TARGETS };
  }
}

/** Where the names of a line are declared, in the tree of a version. */
export async function definitionsIn(deps: NavDeps, input: DefsInput): Promise<DefsDto> {
  const started = performance.now();
  const { path, line, name } = input;
  const dto: DefsDto = { path, sha: input.sha, language: null, words: [], problem: null, ms: 0 };
  try {
    const what = languageOf(path);
    dto.language = what.lang?.title ?? what.known?.title ?? null;
    if (!what.lang) {
      if (what.known) throw new NavProblem("no_rules", { title: what.known.title, grammar: what.known.grammar, installed: !!deps.engine.grammar(what.known.grammar) });
      throw new NavProblem("unknown_language", { ext: what.extension || "(no extension)" });
    }
    const tool = deps.engine.tool();
    if (!tool) throw new NavProblem("no_tool", {});
    const ability = await deps.engine.describe(tool);
    if (!ability.loadsGrammar) throw new NavProblem("old_tool", { version: ability.version });
    const grammar = deps.engine.grammar(what.lang.id);
    if (!grammar) throw new NavProblem("no_grammar", { title: what.lang.title, grammar: what.lang.id, ext: what.extension });

    const look = new Look(deps, what.lang, input.sha);
    const own = (await look.file(path, true))!;
    const root = own.tree.root;
    if (!root) throw new NavProblem("failed", { path, error: "no tree was printed" });
    const text = (n: Node) => textOf(own.bytes, n);
    const onLine = namesOnLine(root, what.lang, line, text);
    // a name given outright is asked about as of column 0; where the line has it says which function it is in
    const asked: { name: string; col: number; at: number }[] = name !== undefined ? [{ name, col: 0, at: onLine.find((n) => n.name === name)?.col ?? -1 }] : onLine.slice(0, MAX_LINE_WORDS).map((n) => ({ ...n, at: n.col }));
    const declared = definitions(root, what.lang, text);
    const imported = what.lang.imports(root, text);
    const bound = boundOnLine(root, what.lang, line, text);
    for (const w of asked) dto.words.push(await look.where(path, line, w.name, w.col, declared, imported, bound, localOf(root, what.lang, line, w.at, w.name, text)));
  } catch (e) {
    if (!(e instanceof NavProblem)) throw e;
    dto.problem = describe(new NavProblem(e.code, { ...partsOf(deps.engine), ...e.parts }));
  }
  dto.ms = Math.round(performance.now() - started);
  return dto;
}
