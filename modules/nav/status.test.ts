import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { forModule } from "../../test/helpers/modules.ts";
import { Engine } from "./engine.ts";
import { detectNavigation, status } from "./status.ts";
import { stubTool } from "./stub/tool.ts";

const { describe } = forModule("nav");

let dir = "";
let stub = { tool: "", grammars: "", dataHome: "" };
beforeEach(() => {
  // other test files run in the same process: what they made the stub do ended with them
  for (const k of Object.keys(process.env)) if (k.startsWith("STUB_")) delete process.env[k];
  // a real path: on macOS the temporary directory is a link (/var to /private/var), and the engine answers where the tool really is
  dir = realpathSync(mkdtempSync(join(tmpdir(), "stet-nav-status-")));
  stub = stubTool(dir, ["typescript", "tsx", "javascript", "python", "kotlin", "go"]);
  mkdirSync(join(dir, "tmp"));
});
afterEach(() => {
  for (const k of Object.keys(process.env)) if (k.startsWith("STUB_")) delete process.env[k];
  rmSync(dir, { recursive: true, force: true });
});

const engine = () => new Engine({ tool: stub.tool, grammars: stub.grammars, dataHome: stub.dataHome, home: join(dir, "home"), tmp: join(dir, "tmp") });

describe("what the machine has, as `stet nav status` says it", () => {
  test("auto shares probes, skips a broken grammar and notices when that grammar is replaced", async () => {
    const e = engine();
    const detect = detectNavigation(() => e);
    const log = join(dir, "probes");
    process.env.STUB_LOG = log;
    process.env.STUB_BAD = "typescript.so";
    expect(await Promise.all([detect(), detect()])).toEqual([true, true]);
    expect(await detect()).toBe(true);
    expect(readFileSync(log, "utf8").match(/^start \w+/gm)).toEqual(["start typescript", "start tsx"]);

    for (const lang of ["tsx", "javascript", "python", "kotlin"]) unlinkSync(join(stub.grammars, `${lang}.so`));
    expect(await detect()).toBe(false);
    delete process.env.STUB_BAD;
    writeFileSync(join(stub.grammars, "typescript.so"), "rebuilt");
    expect(await detect()).toBe(true);
  });

  test("the tool, each grammar of the languages with rules tried with a small file, and the grammars of the others", async () => {
    const s = await status(engine());
    expect(s.tool).toEqual({ path: stub.tool, version: "0.26.9", loadsGrammar: true, asked: stub.tool });
    expect(s.problem).toBeNull();
    expect(s.ownDirectory).toBe(join(stub.dataHome, "stet", "grammars"));
    expect(s.directories).toEqual([{ path: stub.grammars, source: "STET_GRAMMARS", exists: true }]);
    expect(s.grammars.map((g) => [g.language, g.title, g.file === join(stub.grammars, `${g.language}.so`), g.loads, g.error])).toEqual([
      ["typescript", "TypeScript", true, true, null],
      ["tsx", "TSX", true, true, null],
      ["javascript", "JavaScript", true, true, null],
      ["python", "Python", true, true, null],
      ["kotlin", "Kotlin", true, true, null],
    ]);
    // known without rules: whether their grammar is installed
    expect(s.known.map((k) => [k.extension, k.title, k.grammar, k.installed])).toEqual([
      [".java", "Java", "java", false],
      [".rb", "Ruby", "ruby", false],
      [".go", "Go", "go", true],
      [".rs", "Rust", "rust", false],
      [".lua", "Lua", "lua", false],
      [".php", "PHP", "php", false],
      [".swift", "Swift", "swift", false],
      [".cs", "C#", "c_sharp", false],
      [".scala", "Scala", "scala", false],
      [".dart", "Dart", "dart", false],
      [".c", "C", "c", false],
      [".cpp", "C++", "cpp", false],
      [".sh", "Shell", "bash", false],
      [".zig", "Zig", "zig", false],
      [".ex", "Elixir", "elixir", false],
      [".r", "R", "r", false],
      [".vue", "Vue", "vue", false],
    ]);
  });

  test("a grammar that is there and does not load is said to; one that is not there is said to be missing", async () => {
    process.env.STUB_BAD = "python.so";
    unlinkSync(join(stub.grammars, "kotlin.so"));
    const s = await status(engine());
    expect(s.grammars.map((g) => [g.language, g.file === null, g.loads])).toEqual([
      ["typescript", false, true],
      ["tsx", false, true],
      ["javascript", false, true],
      ["python", false, false],
      ["kotlin", true, null],
    ]);
    expect(s.grammars[3]!.error).toContain("cannot open shared object file");
    expect(s.problem).toBeNull();
  });

  test("no tool, or one that cannot load a grammar: said once, and nothing is tried", async () => {
    const asked = join(dir, "no", "tree-sitter");
    // the grammars of the stub are there; none is tried
    const none = await status(new Engine({ tool: asked, grammars: stub.grammars, dataHome: stub.dataHome, home: join(dir, "home"), tmp: dir }));
    expect([none.tool, none.problem?.code, none.problem?.message]).toEqual([null, "no_tool", `tree-sitter is not at ${asked}, as STET_TREE_SITTER says: a name cannot be followed to its definition.`]);
    expect(none.grammars.map((g) => [g.file !== null, g.loads])).toEqual(Array.from({ length: 5 }, () => [true, null]));
    process.env.STUB_NO_LIB = "1";
    const old = await status(engine());
    expect(old.tool).toEqual({ path: stub.tool, version: "0.26.9", loadsGrammar: false, asked: stub.tool });
    expect([old.problem?.code, old.problem?.message]).toEqual(["old_tool", `tree-sitter 0.26.9 at ${stub.tool} cannot load a grammar built for it (--lib-path).`]);
    expect(old.grammars.map((g) => [g.file !== null, g.loads])).toEqual(Array.from({ length: 5 }, () => [true, null]));
  });
});
