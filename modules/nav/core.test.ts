import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ok, stet } from "../../test/helpers/cli.ts";
import { Fixture } from "../../test/helpers/fixture.ts";
import { forModule } from "../../test/helpers/modules.ts";
import { defsText, statusText } from "./core.ts";
import { sampleText, stubTool } from "./stub/tool.ts";

const { describe: suite } = forModule("nav");

suite("stet nav, the commands", () => {
  const f = new Fixture("stet-nav-cli-");
  const tools = realpathSync(mkdtempSync(join(f.root, "..", "stet-nav-tools-")));
  const stub = stubTool(tools, ["typescript", "tsx", "javascript", "python", "kotlin"]);
  const env = { STET_TREE_SITTER: stub.tool, STET_GRAMMARS: stub.grammars, XDG_DATA_HOME: stub.dataHome };
  const cwd = f.root;
  let proc: ReturnType<typeof Bun.spawn> | null = null;
  let base = "";
  let token = "";
  let sha = "";
  const api = (path: string) => fetch(base + path, { headers: { "x-stet-token": token } });
  /** A failed command's error: the CLI prints it as JSON on stderr when not on a terminal. */
  const error = (r: { stderr: string }) => JSON.parse(r.stderr).error as { code: string; message: string };

  beforeAll(async () => {
    f.write("src/util.ts", sampleText("ts-util"));
    f.write("src/app.ts", sampleText("ts-app"));
    f.write("lib/shapes.py", sampleText("py-shapes"));
    f.write("README.md", "# nav\n");
    f.commit("init");
    f.git(["checkout", "-q", "-b", "feat"]);
    await ok(stet(["init"], { cwd, env }));
    sha = (await ok(stet(["version", "create", "--label", "v1"], { cwd, env }))).version.snapshot;
  });

  afterAll(() => {
    proc?.kill();
    f.cleanup();
    rmSync(tools, { recursive: true, force: true });
  });

  test("auto needs a tool and a working grammar, but status still explains missing dependencies", async () => {
    const def = ["nav", "def", "src/app.ts:7", "--name", "helper"];
    const missing = { ...env, STET_TREE_SITTER: join(tools, "missing") };
    expect((await ok(stet(["config", "get", "modules.nav"], { cwd, env }))).value).toBeNull();
    expect((await ok(stet(["nav", "status"], { cwd, env: missing }))).problem.code).toBe("no_tool");
    for (const host of [missing, { ...env, STUB_NO_LIB: "1" }, { ...env, STET_GRAMMARS: stub.dataHome }]) {
      expect(error(await stet(def, { cwd, env: host })).message).toContain("module, which is off");
    }
    expect((await ok(stet(def, { cwd, env }))).words[0].targets[0].path).toBe("src/util.ts");
    expect((await ok(stet(["config", "get", "modules.nav"], { cwd, env }))).value).toBeNull();
    await ok(stet(["config", "set", "modules.nav", "on"], { cwd, env }));
    expect((await stet(def, { cwd, env: missing })).json.problem.code).toBe("no_tool");
    await ok(stet(["config", "set", "modules.nav", "--unset"], { cwd, env }));
  });

  test("explicit off wins even when both dependencies are present", async () => {
    await ok(stet(["config", "set", "modules.nav", "off"], { cwd, env }));
    for (const args of [["nav", "status"], ["nav", "def", "src/app.ts:7", "--name", "helper"]]) {
      const r = await stet(args, { cwd, env });
      expect([r.code, error(r).code, error(r).message]).toEqual([1, "usage", `stet ${args.slice(0, 2).join(" ")} belongs to the nav module, which is off in this repository: stet config set modules.nav on`]);
    }
    const help = await stet(["--help"], { cwd, env, json: false });
    expect(help.stdout).toContain("nav def <path>:<line> [--name <name>] [--at <ref>]");
    expect(help.stdout).toContain("nav status");
    expect(help.stdout.replace(/\s+/g, " ")).toContain("modules.nav (auto or on or off:");
    await ok(stet(["config", "set", "modules.nav", "auto"], { cwd, env }));
  });

  test("stet nav status: the tool, the directories and each grammar", async () => {
    const s = await ok(stet(["nav", "status"], { cwd, env }));
    expect(s.tool).toMatchObject({ path: stub.tool, version: "0.26.9", loadsGrammar: true, asked: stub.tool });
    expect(s.problem).toBeNull();
    expect(s.directories).toEqual([{ path: stub.grammars, source: "STET_GRAMMARS", exists: true }]);
    expect(s.grammars.map((g: { language: string; loads: boolean }) => [g.language, g.loads])).toEqual([
      ["typescript", true],
      ["tsx", true],
      ["javascript", true],
      ["python", true],
      ["kotlin", true],
    ]);
    expect(statusText(s)).toBe(
      [
        `tree-sitter 0.26.9 at ${stub.tool}`,
        `grammars looked for in: ${stub.grammars} [STET_GRAMMARS]`,
        "grammars: TypeScript: ok · TSX: ok · JavaScript: ok · Python: ok · Kotlin: ok",
      ].join("\n"),
    );
  });

  test("stet nav def: a name in a line, found through the file's imports; a line's names; at a version or a commit", async () => {
    const r = await stet(["nav", "def", "src/app.ts:7", "--name", "helper"], { cwd, env });
    expect(r.code).toBe(0);
    expect(r.json).toMatchObject({ path: "src/app.ts", sha, language: "TypeScript", problem: null, at: { ref: "latest", label: "v1" } });
    expect(r.json.words).toEqual([{ name: "helper", col: 0, here: false, targets: [{ path: "src/util.ts", line: 11, end: 13, kind: "function", name: "helper", via: "import" }], truncated: false }]);

    const line = await ok(stet(["nav", "def", "src/app.ts:7"], { cwd, env }));
    expect(line.words.map((w: { name: string; targets: unknown[]; here: boolean }) => `${w.name}: ${w.targets.length} places${w.here ? ", declared here" : ""}`)).toEqual(["twice: 0 places, declared here", "helper: 1 places", "n: 0 places"]);
    // `twice` is a local constant this line declares: there is nowhere to go, though util.ts has a function of that name; `n` is main's parameter
    expect(defsText(line)).toBe("twice: this line declares it\nhelper  function  src/util.ts:11-13  (imported)\nn: a local of this function, declared on line 5");

    const head = await ok(stet(["nav", "def", "src/app.ts:7", "--name", "helper", "--at", "HEAD"], { cwd, env }));
    expect(head.at.ref).toBe("HEAD");
    expect(head.words[0].targets[0].path).toBe("src/util.ts");
    expect(head.sha).toBe(f.git(["rev-parse", "HEAD"]));
  });

  test("nothing found is exit 2; a line's declaration counts as found nothing to go to; a bad ask is a usage error", async () => {
    const none = await stet(["nav", "def", "src/app.ts:7", "--name", "n"], { cwd, env });
    expect([none.code, none.json.words[0].targets]).toEqual([2, []]);
    const own = await stet(["nav", "def", "src/app.ts:5", "--name", "main"], { cwd, env });
    expect([own.code, own.json.words[0].here, defsText(own.json)]).toEqual([2, true, "main: this line declares it"]);
    // a local used on another line is no place to go to either, and no other twice is offered
    const used = await stet(["nav", "def", "src/app.ts:8", "--name", "twice"], { cwd, env });
    expect([used.code, used.json.words[0].targets, defsText(used.json)]).toEqual([2, [], "twice: a local of this function, declared on line 7"]);
    const unknown = await stet(["nav", "def", "README.md:1", "--name", "nav"], { cwd, env });
    expect(unknown.code).toBe(2);
    expect(unknown.json.problem.code).toBe("unknown_language");
    expect(defsText(unknown.json)).toBe("stet does not know the language of .md files.\nFiles stet can follow names in: TypeScript, TSX, JavaScript, Python, Kotlin. These it knows without rules yet: .java .rb .go .rs .lua .php .swift .cs .scala .dart .c .h .cpp .cc .hpp .sh .zig .ex .r .vue.");
    for (const args of [["nav", "def", "src/app.ts"], ["nav", "def", "src/app.ts:x"], ["nav", "def", "src/app.ts:0"], ["nav", "def", "src/app.ts:7", "--name", "a b"], ["nav", "def", "--name", "helper"]]) {
      const r = await stet(args, { cwd, env });
      expect([r.code, error(r).code]).toEqual([1, "usage"]);
    }
    const gone = await stet(["nav", "def", "src/nope.ts:7", "--name", "helper"], { cwd, env });
    expect([gone.code, error(gone).message]).toEqual([2, `text file 'src/nope.ts' at ${sha.slice(0, 10)} not found`]);
  });

  test("the server serves the module under /api/nav while it is on, and refuses it while it is off", async () => {
    const host = stubTool(join(tools, "server"), ["go", "kotlin"]);
    const serverEnv = { ...process.env, ...env, STET_GRAMMARS: host.grammars, STUB_BAD: "kotlin.so" };
    proc = Bun.spawn(["bun", join(import.meta.dir, "..", "..", "src", "cli.ts"), "serve", "--json"], { cwd, env: serverEnv, stdout: "pipe", stderr: "pipe" });
    const reader = (proc.stdout as ReadableStream<Uint8Array>).getReader();
    const { value } = await reader.read();
    reader.releaseLock();
    const info = JSON.parse(new TextDecoder().decode(value));
    base = `http://127.0.0.1:${info.port}`;
    token = info.url.split("token=")[1];

    const modules = async () => ((await (await api("/api/review")).json()) as { ui: { modules: string[] } }).ui.modules;
    expect(await modules()).not.toContain("nav");
    expect((await api("/api/nav/status")).status).toBe(400);
    writeFileSync(join(host.grammars, "typescript.so"), "");
    expect(await modules()).toContain("nav");
    const state = await api("/api/nav/status");
    expect(state.status).toBe(200);
    expect(((await state.json()) as { tool: { version: string }; grammars: unknown[] }).tool.version).toBe("0.26.9");
    const defs = await api(`/api/nav/defs?sha=${sha}&path=src/app.ts&line=7&name=helper`);
    expect(((await defs.json()) as { words: { targets: { path: string }[] }[] }).words[0]!.targets[0]!.path).toBe("src/util.ts");
    expect((await api(`/api/nav/defs?sha=zz&path=src/app.ts&line=7`)).status).toBe(400);
    expect((await fetch(`${base}/api/nav/defs?sha=${sha}&path=src/app.ts&line=7`)).status).toBe(401);
    rmSync(join(host.grammars, "typescript.so"));
    expect(await modules()).not.toContain("nav");
    writeFileSync(join(host.grammars, "typescript.so"), "");

    await ok(stet(["config", "set", "modules.nav", "off"], { cwd, env }));
    const off = await api(`/api/nav/defs?sha=${sha}&path=src/app.ts&line=7&name=helper`);
    expect(off.status).toBe(400);
    expect(((await off.json()) as { error: { code: string; message: string } }).error).toEqual({ code: "usage", message: "GET /api/nav/defs belongs to the nav module, which is off in this repository: stet config set modules.nav on" });
    expect((await api("/api/nav/status")).status).toBe(400);
    expect(await modules()).not.toContain("nav");
    await ok(stet(["config", "set", "modules.nav", "on"], { cwd, env }));
    expect((await api("/api/nav/status")).status).toBe(200);
  });
});
