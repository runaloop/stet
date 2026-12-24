import { closeSync, existsSync, mkdtempSync, openSync, readSync, realpathSync, rmSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { NavProblem } from "./problems.ts";
import { lineStarts, readTree, type Tree } from "./sexpr.ts";

/** The tree-sitter found: where, which version, and whether it can load a grammar built elsewhere. */
export interface Tool {
  path: string;
  version: string | null;
  /** Whether `parse` takes `--lib-path`. */
  loadsGrammar: boolean;
}

export interface Grammar {
  lang: string;
  file: string;
  mtimeMs: number;
  size: number;
}

export interface Parsed {
  tree: Tree;
  bytes: Uint8Array;
}

export interface Dir {
  path: string;
  source: "STET_GRAMMARS" | "stet" | "nvim" | "nvim-treesitter" | "helix";
  exists: boolean;
}

export interface EngineOptions {
  /** `STET_TREE_SITTER`; null looks for `tree-sitter` on the PATH. */
  tool?: string | null;
  /** `STET_GRAMMARS`: directories, separated as the PATH is. */
  grammars?: string | null;
  dataHome?: string | null;
  home?: string;
  /** The CLI is killed after this, whatever it is doing. */
  killMs?: number;
  /** What the CLI itself is given for one parse, in microseconds, as it takes them. */
  parseUs?: number;
  maxBytes?: number;
  parallel?: number;
  /** Trees kept in memory. */
  keep?: number;
  tmp?: string;
}

type Options = Required<EngineOptions>;

/** A grammar's file name in the directories of the editors: Neovim and Helix build `.so` on every Unix. */
export const GRAMMAR_EXTS = process.platform === "darwin" ? ["so", "dylib"] : process.platform === "win32" ? ["dll"] : ["so"];
/** What a grammar is called in a message: `typescript.so`. */
export const GRAMMAR_LIB = GRAMMAR_EXTS[0];
/** Past this the printed tree is not read: a file of the maximum size gives far less. */
const MAX_OUTPUT = 64 << 20;

const isScript = (file: string): boolean => {
  const fd = openSync(file, "r");
  const head = Buffer.alloc(2);
  try {
    readSync(fd, head, 0, 2, 0);
  } finally {
    closeSync(fd);
  }
  return head.toString("latin1") === "#!";
};

/** The executable to run: the one named, else `tree-sitter` on the PATH; behind npm's wrapper, the binary itself. */
function findTool(given: string | null): string | null {
  const name = given?.trim();
  let found: string | null;
  if (!name) found = Bun.which("tree-sitter");
  else if (isAbsolute(name) || name.includes("/")) found = resolve(name);
  else found = Bun.which(name);
  if (!found || !existsSync(found)) return null;
  try {
    const real = realpathSync(found);
    // the npm package puts a node script on the PATH that starts the native binary next to it: start that one
    if (isScript(real)) {
      const native = join(dirname(real), process.platform === "win32" ? "tree-sitter.exe" : "tree-sitter");
      if (existsSync(native) && !isScript(native)) return native;
    }
    return real;
  } catch {
    return found;
  }
}

interface Run {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

async function run(cmd: string[], opts: { cwd: string; timeoutMs: number; input?: Uint8Array }): Promise<Run> {
  // the environment is passed, not inherited: Bun's child would not see what this process adds to it later
  const proc = Bun.spawn(cmd, { cwd: opts.cwd, env: process.env, stdin: opts.input ? new Blob([opts.input as BlobPart]) : "ignore", stdout: "pipe", stderr: "pipe" });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    proc.kill(9);
  }, opts.timeoutMs);
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  clearTimeout(timer);
  return { code, stdout, stderr, timedOut };
}

const strip = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, "");

/** What the CLI said when it failed, without its advice about parser directories, which does not apply here. */
function gist(s: string): string {
  const lines = strip(s)
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !/parser directories|init-config|configuration file to indicate/.test(l));
  return lines.join(" ").slice(0, 400);
}

const memo = <T>(map: Map<string, Promise<T>>, key: string, make: () => Promise<T>): Promise<T> => {
  const hit = map.get(key);
  if (hit) return hit;
  const p = make();
  map.set(key, p);
  p.catch(() => map.delete(key));
  return p;
};

/**
 * Runs the tree-sitter CLI for the languages of a repository. Nothing of tree-sitter is in the process: each parse
 * is a child process reading a copy of one file in a private temporary directory. The tool and the grammars are
 * looked for again as needed, so ones installed while this runs are used without a restart.
 */
export class Engine {
  private readonly o: Options;
  private readonly versions = new Map<string, Promise<string | null>>();
  private readonly capable = new Map<string, Promise<boolean>>();
  private readonly trees = new Map<string, Promise<Parsed>>();
  private dir: string | null = null;
  private count = 0;
  private active = 0;
  private waiting: (() => void)[] = [];

  constructor(opts: EngineOptions = {}) {
    this.o = {
      tool: opts.tool === undefined ? process.env.STET_TREE_SITTER?.trim() || null : opts.tool,
      grammars: opts.grammars === undefined ? process.env.STET_GRAMMARS ?? null : opts.grammars,
      dataHome: opts.dataHome === undefined ? process.env.XDG_DATA_HOME || null : opts.dataHome,
      home: opts.home ?? homedir(),
      killMs: opts.killMs ?? 10_000,
      parseUs: opts.parseUs ?? 2_000_000,
      maxBytes: opts.maxBytes ?? 1 << 20,
      parallel: opts.parallel ?? 4,
      keep: opts.keep ?? 64,
      tmp: opts.tmp ?? tmpdir(),
    };
  }

  /** The value of STET_TREE_SITTER, for the message when it names nothing. */
  get asked(): string | null {
    return this.o.tool;
  }

  /** The executable, or null until there is one: looked for on every call. */
  tool(): string | null {
    return findTool(this.o.tool);
  }

  /** What the executable is and can do, asked once per path. */
  describe(path: string): Promise<{ version: string | null; loadsGrammar: boolean }> {
    const quick = { cwd: this.o.tmp, timeoutMs: this.o.killMs };
    return Promise.all([
      memo(this.versions, path, async () => (await run([path, "--version"], quick)).stdout.match(/\d+\.\d+\.\d+/)?.[0] ?? null),
      memo(this.capable, path, async () => /--lib-path/.test((await run([path, "parse", "--help"], quick)).stdout)),
    ]).then(([version, loadsGrammar]) => ({ version, loadsGrammar }));
  }

  /** stet's own directory, there or not: the hint of a missing grammar names it. */
  ownDirectory(): string {
    return join(this.dataDirectory(), "stet", "grammars");
  }

  /** Where Neovim keeps the grammars nvim-treesitter builds, there or not. */
  nvimDirectory(): string {
    return join(this.dataDirectory(), "nvim", "site", "parser");
  }

  private dataDirectory(): string {
    return this.o.dataHome ?? join(this.o.home, ".local", "share");
  }

  /** The directories grammars are looked in, first asked first. Only those there are, but those of STET_GRAMMARS always. */
  dirs(): Dir[] {
    const out: Dir[] = [];
    const add = (path: string, source: Dir["source"], always: boolean) => {
      const p = path === "~" || path.startsWith("~/") ? join(this.o.home, path.slice(1)) : resolve(path);
      if (out.some((d) => d.path === p)) return;
      if (always || existsSync(p)) out.push({ path: p, source, exists: existsSync(p) });
    };
    for (const d of (this.o.grammars ?? "").split(delimiter).map((s) => s.trim()).filter(Boolean)) add(d, "STET_GRAMMARS", true);
    const data = this.dataDirectory();
    add(join(data, "stet", "grammars"), "stet", false);
    add(join(data, "nvim", "site", "parser"), "nvim", false);
    add(join(data, "nvim", "lazy", "nvim-treesitter", "parser"), "nvim-treesitter", false);
    add(join(data, "helix", "runtime", "grammars"), "helix", false);
    return out;
  }

  /** The grammar of a language, the first found. The disk is asked every time, so one added or rebuilt is seen. */
  grammar(lang: string): Grammar | null {
    for (const d of this.dirs()) {
      if (!d.exists) continue;
      for (const ext of GRAMMAR_EXTS) {
        const file = join(d.path, `${lang}.${ext}`);
        try {
          const s = statSync(file);
          if (s.isFile()) return { lang, file, mtimeMs: s.mtimeMs, size: s.size };
        } catch {
          // not in this one
        }
      }
    }
    return null;
  }

  /**
   * The tree of a file. `key` tells one file from another (a blob id); the grammar's place and time on disk are part
   * of what the tree is kept under, so a grammar rebuilt makes every file parse again.
   */
  parse(g: Grammar, lang: string, key: string, path: string, bytes: Uint8Array): Promise<Parsed> {
    if (bytes.length > this.o.maxBytes) return Promise.reject(new NavProblem("too_large", { path, bytes: bytes.length, max: this.o.maxBytes / 1048576 }));
    const k = `${g.file}:${g.mtimeMs}:${g.size}\n${lang}\n${key}`;
    const hit = this.trees.get(k);
    if (hit) {
      this.trees.delete(k);
      this.trees.set(k, hit);
      return hit;
    }
    const p = this.one(() => this.runParse(g, lang, path, bytes));
    this.trees.set(k, p);
    if (this.trees.size > this.o.keep) this.trees.delete(this.trees.keys().next().value!);
    p.catch(() => this.trees.delete(k));
    return p;
  }

  /** Runs at most `parallel` parses at a time; the others wait their turn. */
  private one<T>(job: () => Promise<T>): Promise<T> {
    if (this.active < this.o.parallel) {
      this.active++;
      return job().finally(() => {
        this.active--;
        this.waiting.shift()?.();
      });
    }
    return new Promise<T>((ready) => this.waiting.push(() => ready(this.one(job))));
  }

  private temp(): string {
    if (!this.dir) {
      this.dir = mkdtempSync(join(this.o.tmp, "stet-nav-"));
      process.once("exit", () => rmSync(this.dir!, { recursive: true, force: true }));
    }
    return this.dir;
  }

  private async runParse(g: Grammar, lang: string, path: string, bytes: Uint8Array): Promise<Parsed> {
    const tool = this.tool();
    if (!tool) throw new NavProblem("no_tool", { tool: this.o.tool });
    const dir = this.temp();
    const file = join(dir, String(++this.count));
    await Bun.write(file, bytes);
    let r: Run;
    try {
      // the exit status alone says nothing: 1 with a tree on stdout is source with errors, still parsed
      r = await run([tool, "parse", "--lib-path", g.file, "--lang-name", lang, "--timeout", String(this.o.parseUs), file], { cwd: dir, timeoutMs: this.o.killMs });
    } finally {
      rmSync(file, { force: true });
    }
    const out = strip(r.stdout);
    const tree = out.startsWith("(") ? readTree(out, lineStarts(bytes)) : null;
    if (tree && out.length <= MAX_OUTPUT) return { tree, bytes };
    if (tree) throw new NavProblem("too_large", { path, bytes: bytes.length, max: this.o.maxBytes / 1048576 });
    const error = gist(r.stderr || out);
    const code = r.timedOut ? "failed" : /load|dlopen|shared object|undefined symbol|language version|abi/i.test(error) ? "bad_grammar" : "failed";
    throw new NavProblem(code, { path, error, timedOut: r.timedOut, seconds: this.o.killMs / 1000, file: g.file });
  }
}
