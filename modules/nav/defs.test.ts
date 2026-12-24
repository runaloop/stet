import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Fixture } from "../../test/helpers/fixture.ts";
import { forModule } from "../../test/helpers/modules.ts";
import { StetError } from "../../src/core/context.ts";
import { definitionsIn, MAX_FILES, MAX_LINE_WORDS, MAX_TARGETS, type DefsDto } from "./defs.ts";
import { Engine } from "./engine.ts";
import { sampleText, stubTool } from "./stub/tool.ts";

const { describe: suite } = forModule("nav");

const env = (name: string, value: string | undefined) => {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
};

/** A repository of the samples, with a stub tree-sitter beside it. */
class Repo {
  readonly f = new Fixture("stet-nav-repo-");
  readonly tools = mkdtempSync(join(this.f.root, "..", "stet-nav-tools-"));
  readonly stub = stubTool(this.tools, ["typescript", "tsx", "javascript", "python", "kotlin"]);
  readonly log = join(this.tools, "parses.log");
  sha = "";
  constructor() {
    mkdirSync(join(this.tools, "tmp"));
  }
  /** Makes this repository's stub the one that logs. */
  start() {
    env("STUB_LOG", this.log);
    rmSync(this.log, { force: true });
  }
  engine(opts: { maxBytes?: number; killMs?: number } = {}) {
    return new Engine({ tool: this.stub.tool, grammars: this.stub.grammars, dataHome: this.stub.dataHome, home: join(this.tools, "home"), tmp: join(this.tools, "tmp"), ...opts });
  }
  lookup(path: string, line: number, name?: string, sha = this.sha, engine = this.engine()): Promise<DefsDto> {
    return definitionsIn({ engine, cwd: this.f.root }, { sha, path, line, ...(name !== undefined ? { name } : {}) });
  }
  parsed(): number {
    try {
      return readFileSync(this.log, "utf8").split("\n").filter((l) => l.startsWith("start")).length;
    } catch {
      return 0;
    }
  }
  cleanup() {
    this.f.cleanup();
    rmSync(this.tools, { recursive: true, force: true });
  }
}

// what a test made the stub do ends with the test
afterEach(() => {
  for (const k of Object.keys(process.env)) if (k.startsWith("STUB_") && k !== "STUB_LOG") env(k, undefined);
});

describe("where a name is declared, in the tree of a version", () => {
  const repo = new Repo();
  beforeAll(() => {
    repo.start();
    const f = repo.f;
    f.write("src/util.ts", sampleText("ts-util"));
    f.write("src/app.ts", sampleText("ts-app"));
    f.write("src/other.ts", sampleText("ts-tree"));
    f.write("lib/format.js", sampleText("js-format"));
    f.write("lib/geometry.py", sampleText("py-geometry"));
    f.write("lib/shapes.py", sampleText("py-shapes"));
    f.write("app/Main.kt", sampleText("kt-main"));
    // files of locals, in three languages: what their own lines bind
    f.write("src/locals.ts", sampleText("ts-locals"));
    f.write("lib/locals.py", sampleText("py-locals"));
    f.write("app/Locals.kt", sampleText("kt-locals"));
    // the same declarations again, far from the first: what the whole tree finds, a file's own imports do not
    f.write("deep/nested/util.ts", sampleText("ts-util"));
    f.write("README.md", "# nav\n");
    f.write("tools/x.go", "package tools\n\nfunc Help() {}\n");
    writeFileSync(f.path("bin.ts"), new Uint8Array([0, 0, 0, 1, 0, 2]));
    repo.sha = f.commit("the samples");
  });
  afterAll(() => repo.cleanup());

  test("in the file, then in what the file imports, then anywhere in the tree: the first step that answers is the only one", async () => {
    // imported: the other util.ts is not named
    expect((await repo.lookup("src/app.ts", 7, "helper")).words[0]?.targets).toEqual([{ path: "src/util.ts", line: 11, end: 13, kind: "function", name: "helper", via: "import" }]);
    // in the file itself
    expect((await repo.lookup("src/util.ts", 15, "helper")).words[0]?.targets).toEqual([{ path: "src/util.ts", line: 11, end: 13, kind: "function", name: "helper", via: "file" }]);
    // imported from a file of another grammar family: a .js from a .ts
    expect((await repo.lookup("src/app.ts", 9, "format")).words[0]?.targets).toEqual([{ path: "lib/format.js", line: 2, end: 4, kind: "function", name: "format", via: "import" }]);
    // Python: `geometry.scale(2)` is the scale of the module imported plain
    expect((await repo.lookup("lib/shapes.py", 8, "scale")).words[0]?.targets).toEqual([{ path: "lib/geometry.py", line: 2, end: 3, kind: "function", name: "scale", via: "import" }]);
    // two declarations through the imports, by place: the function and the class's method
    expect((await repo.lookup("lib/shapes.py", 8, "area")).words[0]?.targets.map((t) => `${t.path}:${t.line}-${t.end}`)).toEqual(["lib/geometry.py:6-7", "lib/geometry.py:15-16"]);
    // Kotlin, in the file
    expect((await repo.lookup("app/Main.kt", 19, "greet")).words[0]?.targets).toEqual([{ path: "app/Main.kt", line: 9, end: 9, kind: "function", name: "greet", via: "file" }]);
    // the whole tree: a file that imports nothing, so both places are named
    expect((await repo.lookup("src/other.ts", 2, "helper")).words[0]).toEqual({
      name: "helper",
      col: 0,
      here: false,
      targets: [
        { path: "deep/nested/util.ts", line: 11, end: 13, kind: "function", name: "helper", via: "tree" },
        { path: "src/util.ts", line: 11, end: 13, kind: "function", name: "helper", via: "tree" },
      ],
      truncated: false,
    });
    expect((await repo.lookup("src/other.ts", 2, "Box")).words[0]?.targets.map((t) => `${t.kind} ${t.path}:${t.line}-${t.end}`)).toEqual(["class deep/nested/util.ts:17-25", "class src/util.ts:17-25"]);
  });

  test("on the line that declares the name there is nowhere to go: not nearer, and the same name elsewhere is another thing", async () => {
    expect((await repo.lookup("src/util.ts", 11, "helper")).words[0]).toEqual({ name: "helper", col: 0, here: true, targets: [], truncated: false });
    // a class's method on its own line
    expect((await repo.lookup("lib/geometry.py", 15, "area")).words[0]?.here).toBe(true);
    // a local on its own line, inside a function: `const twice = helper(n)` binds a twice of its own, though util.ts
    // declares another at its top, and the file imports from it
    expect((await repo.lookup("src/locals.ts", 6, "twice")).words[0]).toEqual({ name: "twice", col: 0, here: true, targets: [], truncated: false });
    // the other names of that line still go where they are declared
    expect((await repo.lookup("src/locals.ts", 6)).words.map((w) => `${w.name}${w.here ? " here" : ""}`)).toEqual(["twice here", "helper", "n"]);
    expect((await repo.lookup("src/app.ts", 7, "twice")).words[0]).toEqual({ name: "twice", col: 0, here: true, targets: [], truncated: false });
    // Python: `a = b = 1` binds both; Kotlin: a `val` inside a function
    expect((await repo.lookup("lib/locals.py", 7)).words.map((w) => `${w.name}${w.here ? " here" : ""}`)).toEqual(["a here", "b here"]);
    expect((await repo.lookup("app/Locals.kt", 5, "local")).words[0]?.here).toBe(true);
    // a use of a local on another line: it is the function's own, and the twice of util.ts is not offered for it
    expect((await repo.lookup("src/app.ts", 8, "twice")).words[0]).toEqual({ name: "twice", col: 0, here: false, local: 7, targets: [], truncated: false });
    expect((await repo.lookup("src/locals.ts", 9, "sum")).words[0]).toEqual({ name: "sum", col: 0, here: false, local: 7, targets: [], truncated: false });
    // a parameter as well, in the three languages
    expect((await repo.lookup("src/locals.ts", 9, "items")).words[0]?.local).toBe(5);
    expect((await repo.lookup("lib/locals.py", 10, "items")).words[0]?.local).toBe(5);
    expect((await repo.lookup("app/Locals.kt", 5, "items")).words[0]?.local).toBe(4);
  });

  test("a name nothing declares, a line's names left to right, no more than a few of them", async () => {
    expect((await repo.lookup("src/app.ts", 7, "n")).words[0]).toEqual({ name: "n", col: 0, here: false, local: 5, targets: [], truncated: false });
    expect((await repo.lookup("src/app.ts", 7)).words.map((w) => w.name)).toEqual(["twice", "helper", "n"]);
    expect((await repo.lookup("src/app.ts", 7)).words[1]?.col).toBe(16);
    // the name the line declares and nine more: eight are asked about, left to right
    const many = await repo.lookup("src/other.ts", 3);
    expect(many.words).toHaveLength(MAX_LINE_WORDS);
    expect(many.words.map((w) => w.name)).toEqual(["many", "a1", "a2", "a3", "a4", "a5", "a6", "a7"]);
  });

  test("the answer says what was asked, in which language, and how long it took; a short sha is enough", async () => {
    const dto = await repo.lookup("src/app.ts", 7, "helper", repo.sha.slice(0, 7));
    expect(dto).toMatchObject({ path: "src/app.ts", sha: repo.sha.slice(0, 7), language: "TypeScript", problem: null });
    expect(dto.ms).toBeGreaterThanOrEqual(0);
    expect((await repo.lookup("lib/shapes.py", 8, "scale")).language).toBe("Python");
    expect((await repo.lookup("README.md", 1, "nav")).language).toBeNull();
    expect((await repo.lookup("tools/x.go", 1, "Help")).language).toBe("Go");
  });

  test("a file the version does not have is not found; one that is not text says so", async () => {
    await expect(repo.lookup("src/nope.ts", 1, "x")).rejects.toBeInstanceOf(StetError);
    await expect(repo.lookup("src/nope.ts", 1, "x")).rejects.toThrow(`text file 'src/nope.ts' at ${repo.sha.slice(0, 10)} not found`);
    const bin = await repo.lookup("bin.ts", 1, "x");
    expect([bin.problem?.code, bin.problem?.message]).toEqual(["not_text", "bin.ts is not a text file."]);
  });

  test("every reason a lookup cannot run, with what to do about it", async () => {
    const problem = async (path: string, name: string) => {
      const dto = await repo.lookup(path, 1, name);
      expect(dto.words).toEqual([]);
      return dto.problem!;
    };
    // a language stet does not know
    const unknown = await problem("README.md", "nav");
    expect([unknown.code, unknown.message]).toEqual(["unknown_language", "stet does not know the language of .md files."]);
    expect(unknown.hint).toBe("Files stet can follow names in: TypeScript, TSX, JavaScript, Python, Kotlin. These it knows without rules yet: .java .rb .go .rs .lua .php .swift .cs .scala .dart .c .h .cpp .cc .hpp .sh .zig .ex .r .vue.");
    // a language stet knows without rules: whether its grammar is there is said either way
    const noRules = await problem("tools/x.go", "Help");
    expect([noRules.code, noRules.message]).toEqual(["no_rules", "go.so is not installed either, and this stet has no definition rules for Go yet."]);
    expect(noRules.hint).toBe("Languages with definition rules: TypeScript, TSX, JavaScript, Python, Kotlin. Adding a language is an entry in modules/nav/langs.ts.");
    writeFileSync(join(repo.stub.grammars, "go.so"), "");
    expect((await problem("tools/x.go", "Help")).message).toBe("go.so is installed, and this stet has no definition rules for Go yet.");
    unlinkSync(join(repo.stub.grammars, "go.so"));
    // no grammar for a language with rules: how to add one, both ways
    unlinkSync(join(repo.stub.grammars, "kotlin.so"));
    const noGrammar = await problem("app/Main.kt", "build");
    const own = join(repo.stub.dataHome, "stet", "grammars");
    expect([noGrammar.code, noGrammar.message]).toEqual(["no_grammar", `No tree-sitter grammar for Kotlin (kotlin.so): names in .kt files stay where they are. Looked in: ${repo.stub.grammars}.`]);
    expect(noGrammar.hint).toBe(
      [
        "Add a grammar, either way:",
        `  In Neovim with nvim-treesitter: :TSInstall kotlin. It lands where stet looks: ${join(repo.stub.dataHome, "nvim", "site", "parser")}`,
        "  With the tree-sitter CLI, which needs a C compiler:",
        "    git clone https://github.com/tree-sitter/tree-sitter-kotlin",
        `    tree-sitter build -o ${own}/kotlin.so tree-sitter-kotlin`,
        `${own} is stet's own directory; it is looked in without any setting.`,
        "A grammar added now works on the next gd; nothing to restart. Other directories: STET_GRAMMARS=<dir> stet serve",
      ].join("\n"),
    );
    // a grammar added now is found now
    writeFileSync(join(repo.stub.grammars, "kotlin.so"), "");
    expect((await repo.lookup("app/Main.kt", 19, "build")).words[0]?.targets).toHaveLength(1);

    // no tool, or one that cannot load a grammar
    const asked = join(repo.tools, "no", "tree-sitter");
    const noTool = (await repo.lookup("app/Main.kt", 1, "build", repo.sha, new Engine({ tool: asked, tmp: repo.tools }))).problem!;
    expect([noTool.code, noTool.message]).toEqual(["no_tool", `tree-sitter is not at ${asked}, as STET_TREE_SITTER says: a name cannot be followed to its definition.`]);
    expect(noTool.hint).toContain("    STET_TREE_SITTER=/path/to/tree-sitter stet serve");
    env("STUB_NO_LIB", "1");
    const old = await problem("app/Main.kt", "build");
    expect([old.code, old.message]).toEqual(["old_tool", "tree-sitter 0.26.9 at /tmp/nowhere cannot load a grammar built for it (--lib-path).".replace("/tmp/nowhere", repo.stub.tool)]);
    expect(old.hint).toContain("0.26 loads a grammar");

    // a grammar that does not load, a file too large, a run that does not end
    env("STUB_NO_LIB", undefined);
    env("STUB_BAD", "kotlin.so");
    const bad = await problem("app/Main.kt", "build");
    expect(bad.code).toBe("bad_grammar");
    expect(bad.message).toContain(`does not load`);
    expect(bad.hint).toContain("STET_GRAMMARS=<dir> stet serve");
    env("STUB_BAD", undefined);
    const large = await repo.lookup("src/util.ts", 15, "helper", repo.sha, repo.engine({ maxBytes: 100 }));
    expect([large.problem?.code, large.problem?.message]).toEqual(["too_large", "src/util.ts is 753 bytes: over the 100 bytes a file may have to be parsed."]);
    env("STUB_SLEEP_MS", "800");
    const slow = await repo.lookup("src/util.ts", 15, "helper", repo.sha, repo.engine({ killMs: 150 }));
    expect([slow.problem?.code, slow.problem?.message]).toEqual(["failed", "tree-sitter did not finish on src/util.ts in 0.15 s and was stopped."]);
  });
});

describe("the limits of a lookup", () => {
  const repo = new Repo();
  beforeAll(() => {
    repo.start();
    const f = repo.f;
    // thirty files near the one asked about declare `scale`, and five far away: the geometry sample each, told apart
    // by a last line, which the stub's recorded tree does not reach
    for (const dir of ["near", "far"]) {
      const n = dir === "near" ? 30 : 5;
      for (let i = 1; i <= n; i++) f.write(`${dir}/${dir[0]}${String(i).padStart(2, "0")}.py`, `${sampleText("py-geometry")}# ${i}\n`);
    }
    // the file asked about names `scale` and does not declare it: the shapes sample, as it is
    f.write("near/open.py", sampleText("py-shapes"));
    repo.sha = f.commit("many");
  });
  afterAll(() => repo.cleanup());

  test("a few files near the one asked about are read, not every file of the tree; a few places are named", async () => {
    const dto = await repo.lookup("near/open.py", 8, "scale");
    const word = dto.words[0]!;
    expect(word.targets).toHaveLength(MAX_TARGETS);
    expect(word.truncated).toBe(true);
    // far/ sorts before near/: the files were taken by nearness, not by name
    expect(word.targets.every((t) => t.path.startsWith("near/") && t.via === "tree")).toBe(true);
    // the file asked about, and MAX_FILES candidates: the five far ones were never read
    expect(repo.parsed()).toBe(1 + MAX_FILES);
    expect(readdirSync(join(repo.f.root, "far"))).toHaveLength(5);
  });
});
