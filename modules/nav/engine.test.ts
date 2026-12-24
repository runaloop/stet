import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { forModule } from "../../test/helpers/modules.ts";
import { Engine, type EngineOptions } from "./engine.ts";
import { NavProblem, describe as described } from "./problems.ts";
import { sample, sampleText, stubTool } from "./stub/tool.ts";

const { describe } = forModule("nav");

/** The sample each language's grammar answers for. */
const SAMPLE: Record<string, { name: string; file: string }> = {
  typescript: { name: "ts-util", file: "src/util.ts" },
  python: { name: "py-geometry", file: "lib/geometry.py" },
  kotlin: { name: "kt-main", file: "app/Main.kt" },
};

let dir = "";
let stub = { tool: "", grammars: "", dataHome: "" };
let log = "";
const saved: Record<string, string | undefined> = {};
const env = (name: string, value: string | undefined) => {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
};

beforeEach(() => {
  // a real path: on macOS the temporary directory is a link (/var to /private/var), and the engine answers where the tool really is
  dir = realpathSync(mkdtempSync(join(tmpdir(), "stet-nav-test-")));
  stub = stubTool(dir, Object.keys(SAMPLE));
  mkdirSync(join(dir, "tmp"));
  log = join(dir, "parses.log");
  env("STUB_LOG", log);
});

afterEach(() => {
  for (const k of Object.keys(process.env)) if (k.startsWith("STUB_")) env(k, undefined);
  for (const [k, v] of Object.entries(saved)) env(k, v);
  for (const k of Object.keys(saved)) delete saved[k];
  rmSync(dir, { recursive: true, force: true });
});

const engine = (opts: EngineOptions = {}) =>
  new Engine({ tool: stub.tool, grammars: stub.grammars, dataHome: stub.dataHome, home: join(dir, "home"), tmp: join(dir, "tmp"), ...opts });

/** A parse of the sample of `lang`, as the lookup asks for one: by blob id. */
const parse = (e: Engine, lang: string, key = lang) => e.parse(e.grammar(lang)!, lang, key, SAMPLE[lang]!.file, sample(SAMPLE[lang]!.name));

/** The problem a parse fails with. */
async function problem(p: Promise<unknown>): Promise<NavProblem> {
  try {
    await p;
  } catch (e) {
    if (e instanceof NavProblem) return e;
    throw e;
  }
  throw new Error("it did not fail");
}

/** What the stub was asked to parse: each with when it began and ended. */
function runs(): { lang: string; start: number; end: number }[] {
  const out: { lang: string; start: number; end: number }[] = [];
  for (const line of (existsSync(log) ? readFileSync(log, "utf8") : "").trim().split("\n").filter(Boolean)) {
    const [what, lang, at] = line.split(" ");
    if (what === "start") out.push({ lang: lang!, start: Number(at), end: 0 });
    else out.find((r) => r.lang === lang && !r.end)!.end = Number(at);
  }
  return out;
}

describe("the engine: the tree-sitter of the machine, run for the files of a tree", () => {
  test("the tool is found and described; the grammars are those of STET_GRAMMARS, then stet's own and the editors'", async () => {
    const e = engine({ grammars: [join(dir, "nowhere"), stub.grammars].join(delimiter) });
    expect(e.asked).toBe(stub.tool);
    expect(e.tool()).toBe(stub.tool);
    expect(await e.describe(e.tool()!)).toEqual({ version: "0.26.9", loadsGrammar: true });
    expect(e.dirs()).toEqual([
      { path: join(dir, "nowhere"), source: "STET_GRAMMARS", exists: false },
      { path: stub.grammars, source: "STET_GRAMMARS", exists: true },
    ]);
    expect(e.grammar("typescript")).toMatchObject({ lang: "typescript", file: join(stub.grammars, "typescript.so") });
    expect(e.grammar("ruby")).toBeNull();

    // stet's own directory and Neovim's are looked in under the data directory, once they are there
    mkdirSync(join(stub.dataHome, "stet", "grammars"), { recursive: true });
    mkdirSync(join(stub.dataHome, "nvim", "site", "parser"), { recursive: true });
    writeFileSync(join(stub.dataHome, "stet", "grammars", "python.so"), "");
    writeFileSync(join(stub.dataHome, "nvim", "site", "parser", "ruby.so"), "");
    expect(e.ownDirectory()).toBe(join(stub.dataHome, "stet", "grammars"));
    expect(e.nvimDirectory()).toBe(join(stub.dataHome, "nvim", "site", "parser"));
    expect(e.dirs().map((d) => [d.source, d.exists])).toEqual([
      ["STET_GRAMMARS", false],
      ["STET_GRAMMARS", true],
      ["stet", true],
      ["nvim", true],
    ]);
    // first asked, first found: python is in STET_GRAMMARS and in stet's own
    expect(e.grammar("python")?.file).toBe(join(stub.grammars, "python.so"));
    expect(e.grammar("ruby")?.file).toBe(join(stub.dataHome, "nvim", "site", "parser", "ruby.so"));

    // `~/…` is the home directory; the data directory is XDG's, else ~/.local/share
    const tiled = new Engine({ tool: stub.tool, grammars: `~/grammars${delimiter}~`, home: join(dir, "home"), tmp: dir });
    expect(tiled.dirs().map((d) => d.path)).toEqual([join(dir, "home", "grammars"), join(dir, "home")]);
    expect(tiled.nvimDirectory()).toBe(join(dir, "home", ".local", "share", "nvim", "site", "parser"));
  });

  test("the environment is read as the engine is made: STET_TREE_SITTER, STET_GRAMMARS, XDG_DATA_HOME", () => {
    for (const k of ["STET_TREE_SITTER", "STET_GRAMMARS", "XDG_DATA_HOME"]) saved[k] = process.env[k];
    env("STET_TREE_SITTER", stub.tool);
    env("STET_GRAMMARS", stub.grammars);
    env("XDG_DATA_HOME", stub.dataHome);
    const e = new Engine({ tmp: dir });
    expect(e.asked).toBe(stub.tool);
    expect(e.tool()).toBe(stub.tool);
    expect(e.dirs()).toEqual([{ path: stub.grammars, source: "STET_GRAMMARS", exists: true }]);
    expect(e.ownDirectory()).toBe(join(stub.dataHome, "stet", "grammars"));
  });

  test("a parse gives the tree and the file's bytes; a file is parsed once while its grammar is the same on disk", async () => {
    const e = engine();
    const g = e.grammar("typescript")!;
    const first = e.parse(g, "typescript", "blob-1", "src/util.ts", sample("ts-util"));
    expect(e.parse(g, "typescript", "blob-1", "src/util.ts", sample("ts-util"))).toBe(first);
    const one = await first;
    expect(one.tree.root?.kind).toBe("program");
    expect(new TextDecoder().decode(one.bytes)).toBe(sampleText("ts-util"));
    await parse(e, "typescript", "blob-2");
    await parse(e, "python");
    expect(runs().map((r) => r.lang)).toEqual(["typescript", "typescript", "python"]);
    // the grammar rebuilt: every file parses again
    writeFileSync(join(stub.grammars, "typescript.so"), "rebuilt");
    await parse(e, "typescript", "blob-1");
    expect(runs().map((r) => r.lang)).toEqual(["typescript", "typescript", "python", "typescript"]);
  });

  test("a file with errors in it is a tree, not a failure", async () => {
    const e = engine();
    const { tree } = await e.parse(e.grammar("typescript")!, "typescript", "broken", "src/broken.ts", sample("ts-broken"));
    expect([tree.errors, tree.root?.kind]).toEqual([3, "program"]);
  });

  test("what cannot be parsed is said with a code, a message and what to do about it", async () => {
    // over the size a file may have: nothing is run
    const e = engine({ maxBytes: 100 });
    const big = await problem(e.parse(e.grammar("typescript")!, "typescript", "b", "big.ts", sample("ts-util")));
    expect([big.code, big.parts.path, big.parts.max]).toEqual(["too_large", "big.ts", 100 / 1048576]);
    expect(described(big)).toMatchObject({ code: "too_large", hint: null });
    expect(runs()).toHaveLength(0);

    // a grammar the tool cannot load
    env("STUB_BAD", "python.so");
    const bad = await problem(parse(engine(), "python"));
    expect(bad.code).toBe("bad_grammar");
    expect(bad.parts).toMatchObject({ file: join(stub.grammars, "python.so"), path: "lib/geometry.py" });
    expect(bad.parts.error).toContain("cannot open shared object file");
    expect(described(bad).message).toContain("does not load");

    // a run that does not end is stopped
    env("STUB_BAD", undefined);
    env("STUB_SLEEP_MS", "800");
    const slow = await problem(engine({ killMs: 150 }).parse(e.grammar("typescript")!, "typescript", "s", "slow.ts", sample("ts-util")));
    expect([slow.code, slow.parts.timedOut, slow.parts.seconds]).toEqual(["failed", true, 0.15]);
    expect(described(slow).message).toBe("tree-sitter did not finish on slow.ts in 0.15 s and was stopped.");

    // no tool at all: said before anything is run
    const none = await problem(new Engine({ tool: join(dir, "no", "tree-sitter"), tmp: dir }).parse({ lang: "typescript", file: "typescript.so", mtimeMs: 0, size: 0 }, "typescript", "n", "x.ts", sample("ts-util")));
    expect([none.code, none.parts.tool]).toEqual(["no_tool", join(dir, "no", "tree-sitter")]);
    expect(described(none).message).toBe(`tree-sitter is not at ${join(dir, "no", "tree-sitter")}, as STET_TREE_SITTER says: a name cannot be followed to its definition.`);
  });

  test("a tool without --lib-path is said to be unable to load a grammar; its version is read from --version", async () => {
    env("STUB_NO_LIB", "1");
    expect(await engine().describe(stub.tool)).toEqual({ version: "0.26.9", loadsGrammar: false });
    env("STUB_NO_LIB", undefined);
    env("STUB_VERSION", "0.25.3");
    expect(await engine().describe(stub.tool)).toEqual({ version: "0.25.3", loadsGrammar: true });
  });

  test("a few parses run at a time; the others wait their turn", async () => {
    env("STUB_SLEEP_MS", "150");
    const e = engine({ parallel: 2 });
    const began = performance.now();
    await Promise.all(Array.from({ length: 5 }, (_, i) => parse(e, "typescript", `k${i}`)));
    const took = performance.now() - began;
    // two at a time make three rounds of 150 ms, and never three at once
    expect(took).toBeGreaterThan(400);
    expect(took).toBeLessThan(1400);
    const r = runs();
    expect(r).toHaveLength(5);
    expect(r.every((x) => x.end > x.start)).toBe(true);
    expect(Math.max(...r.map((x) => r.filter((y) => y.start <= x.start && y.end > x.start).length))).toBe(2);
  });

  test("the file is parsed from a copy in a private temporary directory, removed after each run", async () => {
    const e = engine();
    await parse(e, "typescript", "a");
    await parse(e, "python", "b");
    const made = readdirSync(join(dir, "tmp"));
    expect(made).toHaveLength(1);
    expect(made[0]).toMatch(/^stet-nav-/);
    expect(readdirSync(join(dir, "tmp", made[0]!))).toEqual([]);
  });

  test("a few trees are kept, the oldest making room for a new one", async () => {
    const e = engine({ keep: 2 });
    await parse(e, "typescript", "a");
    await parse(e, "typescript", "b");
    await parse(e, "typescript", "c");
    await parse(e, "typescript", "c");
    expect(runs()).toHaveLength(3);
    // c made room by pushing a out; a parses again, and pushes b out in its turn
    await parse(e, "typescript", "a");
    expect(runs()).toHaveLength(4);
    await parse(e, "typescript", "c");
    await parse(e, "typescript", "b");
    expect(runs()).toHaveLength(5);
  });
});
