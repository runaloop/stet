// The nav module in a real Firefox, through the WebDriver BiDi the repository's ui-check uses: the marks that say a
// name can be followed, the note beside a name, and what `gd`, `gu` and the clicks do.
//
// Not a step of `bun run check`: it needs Firefox, the tree-sitter CLI and a grammar for TypeScript on the machine.
//   bun modules/nav/browser-check.ts
//
// STET_NAV_CHECK_OUT names the directory Firefox's profile and the screenshots go to. Firefox has to read it: a snap
// Firefox reads nothing under a hidden directory, nor the system's temporary one. Without the variable it is a
// directory of the repository, else one of the home directory. The screenshots stay there when the run is over.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { Subprocess } from "bun";
import { Bidi, KEY } from "../../test/perf/bidi.ts";
import type { NavStatusDto } from "./types.ts";

const ROOT = join(import.meta.dir, "..", "..");
const CLI = join(ROOT, "src", "cli.ts");
const LIMIT_MIN = 4;
const env = { ...process.env, GIT_AUTHOR_NAME: "nav", GIT_AUTHOR_EMAIL: "nav@example.com", GIT_COMMITTER_NAME: "nav", GIT_COMMITTER_EMAIL: "nav@example.com" };

function run(cwd: string, cmd: string[]): string {
  const r = Bun.spawnSync(cmd, { cwd, env, stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`${cmd.join(" ")}: ${r.stderr.toString() || r.stdout.toString()}`);
  return r.stdout.toString();
}

async function firstMatch(stream: ReadableStream<Uint8Array>, re: RegExp, ms: number): Promise<string> {
  const reader = stream.getReader();
  let buf = "";
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const { value, done } = await Promise.race([reader.read(), Bun.sleep(deadline - Date.now()).then(() => ({ value: undefined, done: true }))]);
    if (done) break;
    buf += new TextDecoder().decode(value);
    const m = re.exec(buf);
    if (m) {
      reader.releaseLock();
      return m[1] ?? m[0];
    }
  }
  throw new Error(`no ${re} in: ${buf.slice(0, 300)}`);
}

if (!Bun.which("firefox")) {
  console.log("nothing to check: Firefox is not on the PATH");
  process.exit(2);
}
if (!Bun.which("git")) {
  console.log("nothing to check: git is not on the PATH");
  process.exit(2);
}

/** Whether Firefox is the snap's, which reads neither a hidden directory nor the system's temporary one: told by its launcher, a script of the snap's. */
const snapped = (): boolean => {
  const bin = Bun.which("firefox");
  if (!bin) return false;
  const head = readFileSync(bin).subarray(0, 4096).toString("latin1");
  return !head.includes("\0") && /snap/.test(head);
};

// where Firefox's profile and the screenshots go
const out = (() => {
  const given = process.env.STET_NAV_CHECK_OUT;
  if (given) return given;
  const snap = snapped();
  const readable = (p: string) => !(snap && p.split("/").includes("tmp")) && !p.split("/").some((part) => part.startsWith("."));
  for (const candidate of [join(ROOT, "perf-out", "nav"), join(homedir(), "stet-nav-check")]) if (readable(candidate)) return candidate;
  throw new Error("no directory that Firefox can read was found for its profile: name one in STET_NAV_CHECK_OUT");
})();
const shots = join(out, "shots");
mkdirSync(shots, { recursive: true });

// the repository of the check: two files at the base, a third and a Ruby file in the first version, one line of the first changed there, and a thread on lines of the third
const repo = realpathSync(mkdtempSync(join(tmpdir(), "stet-nav-check-repo-")));
const write = (path: string, lines: string[]) => {
  mkdirSync(join(repo, path, ".."), { recursive: true });
  writeFileSync(join(repo, path), lines.join("\n") + "\n");
};
write("src/util.ts", ["export function helper(n: number): number {", "  return n * 2;", "}", "", "export const ORIGIN = { x: 0, y: 0 };", "", "// the same name as the local of main: never the place gd offers", "export function twice(n: number): number {", "  return helper(n) + helper(n);", "}"]);
write("src/geo.ts", ["export interface Point {", "  x: number;", "  y: number;", "}", "", "export function distance(a: Point, b: Point): number {", "  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);", "}"]);
run(repo, ["git", "init", "-q", "-b", "main"]);
run(repo, ["git", "add", "-A"]);
run(repo, ["git", "commit", "-q", "-m", "base"]);
write("src/app.ts", ['import { helper } from "./util";', 'import { distance } from "./geo";', "", "export function main(n: number) {", "  const twice = helper(n);", "  const d = distance(ORIGIN, { x: twice, y: 1 });", "  return d;", "}"]);
write("tools/report.rb", ["def report(items)", "  items.map { |i| i.to_s }", "end"]);
// a line the first version changes: in a diff of two columns it is on both sides
write("src/util.ts", ["export function helper(n: number): number {", "  return n * 2;", "}", "", "export const ORIGIN = { x: 0, y: 0 };", "", "// the same name as the local of main: never the place gd offers", "export function twice(n: number): number {", "  return helper(n) * 2;", "}"]);
run(repo, ["git", "add", "-A"]);
run(repo, ["bun", CLI, "init", "--staged", "--json"]);
run(repo, ["bun", CLI, "version", "create", "--json"]);
run(repo, ["bun", CLI, "comment", "add", "--file", "src/app.ts", "--range", "5-6", "--at", "1", "--body", "check what main returns", "--as", "reviewer", "--json"]);
run(repo, ["bun", CLI, "config", "set", "modules.nav", "on"]);

let server: Subprocess<"ignore", "pipe", "ignore"> | undefined;
let firefox: Subprocess<"ignore", "ignore", "pipe"> | undefined;
const stopChildren = async () => {
  if (firefox?.exitCode === null) {
    await Promise.race([firefox.exited, Bun.sleep(1000)]);
    if (firefox.exitCode === null) firefox.kill();
  }
  if (server?.exitCode === null) server.kill();
  await Promise.race([Promise.all([firefox?.exited, server?.exited]), Bun.sleep(5000)]);
};
process.on("exit", () => {
  if (firefox?.exitCode === null) firefox.kill();
  if (server?.exitCode === null) server.kill();
  // Firefox writes to its profile until it has exited: the folder goes after that, when it has
  rmSync(join(out, "prof"), { recursive: true, force: true });
  rmSync(repo, { recursive: true, force: true });
});
process.on("SIGINT", () => void stopChildren().then(() => process.exit(130)));
process.on("SIGTERM", () => void stopChildren().then(() => process.exit(143)));

const checks: [string, boolean, unknown][] = [];
const say = (name: string, ok: boolean, detail: unknown = "") => checks.push([name, ok, detail]);
const report = (code: number): number => {
  let failed = 0;
  for (const [name, ok, detail] of checks) {
    if (!ok) failed++;
    console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `: ${JSON.stringify(detail)}`}`);
  }
  console.log(`screenshots: ${shots}`);
  return failed ? 1 : code;
};
let timedOut = false;
setTimeout(async () => {
  timedOut = true;
  say(`the run ends within ${LIMIT_MIN} minutes`, false, { after: checks.at(-1)?.[0] ?? null });
  report(1);
  await stopChildren();
  process.exit(1);
}, LIMIT_MIN * 60_000).unref();

// the tool and the grammar come from the machine: without them there is nothing the marks could show
const status = JSON.parse(run(repo, ["bun", CLI, "nav", "status", "--json"])) as NavStatusDto;
const typescript = status.grammars.find((g) => g.language === "typescript");
if (status.problem || !typescript?.loads) {
  console.log(`nothing to check: ${status.problem?.message ?? "the tree-sitter grammar for TypeScript does not load"}\nstet nav status says what to do.`);
  process.exit(2);
}

server = Bun.spawn(["bun", CLI, "serve", "--json"], { cwd: repo, env, stdout: "pipe", stderr: "ignore" });
const url = JSON.parse(await firstMatch(server.stdout, /^(\{.*\})$/m, 20_000)).url as string;
// Firefox writes to its profile until it has exited: the folder is new for each run, and goes after that
const prof = join(out, "prof");
rmSync(prof, { recursive: true, force: true });
mkdirSync(prof);
writeFileSync(join(prof, "user.js"), "");
firefox = Bun.spawn(["firefox", "--headless", "--no-remote", "--profile", prof, "--remote-debugging-port=0"], { stdout: "ignore", stderr: "pipe" });

let code = 1;
try {
  const ws = await firstMatch(firefox.stderr, /WebDriver BiDi listening on (ws:\/\/\S+)/, 30_000);
  const b = await Bidi.connect(`${ws}/session`);
  const sleep = (ms: number) => b.eval(`new Promise(r => setTimeout(r, ${ms}))`);
  const pointer = (actions: unknown[]) => b.send("input.performActions", { context: b.context, actions: [{ type: "pointer", id: "mouse", parameters: { pointerType: "mouse" }, actions }] });
  const keys = (...ks: string[]) => b.send("input.performActions", { context: b.context, actions: [{ type: "key", id: "kbd", actions: ks.flatMap((k) => [{ type: "keyDown", value: k }, { type: "keyUp", value: k }]) }] });
  const mod = (value: string, down: boolean) => b.send("input.performActions", { context: b.context, actions: [{ type: "key", id: "kbd", actions: down ? [{ type: "keyDown", value }] : [{ type: "keyUp", value }] }] });
  const waitFor = (expr: string, ms = 5000) => b.eval(`new Promise(r => { const end = Date.now() + ${ms}; const t = () => { let v; try { v = ${expr}; } catch { v = null; } if (v || Date.now() > end) r(v); else setTimeout(t, 50); }; t(); })`);
  type Spot = { x: number; y: number } | null;
  // the centre of a word on the line whose text has `line`: the first place on screen where the word is drawn
  const where = (line: string, word: string) =>
    b.eval(`(() => {
    for (const c of document.querySelectorAll("diffs-container")) {
      for (const el of c.shadowRoot?.querySelectorAll("[data-line]") ?? []) {
        if (!(el.textContent ?? "").includes(${JSON.stringify(line)})) continue;
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) {
          const i = (node.textContent ?? "").indexOf(${JSON.stringify(word)});
          if (i < 0) continue;
          const range = document.createRange();
          range.setStart(node, i); range.setEnd(node, i + ${JSON.stringify(word)}.length);
          const r = range.getBoundingClientRect();
          if (r.width) return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
        }
      }
    }
    return null;
  })()`) as Promise<Spot>;
  // the left edge of that line, outside its text: the pointer there rests on no name
  const edge = (line: string) =>
    b.eval(`(() => {
    for (const c of document.querySelectorAll("diffs-container")) {
      for (const el of c.shadowRoot?.querySelectorAll("[data-line]") ?? []) {
        if (!(el.textContent ?? "").includes(${JSON.stringify(line)})) continue;
        const r = el.getBoundingClientRect();
        if (r.width) return { x: Math.round(r.left + 1), y: Math.round(r.top + r.height / 2) };
      }
    }
    return null;
  })()`) as Promise<Spot>;
  const hoverAt = (p: Spot) => pointer([{ type: "pointerMove", x: p!.x, y: p!.y }]);
  const clickAt = async (p: Spot, times = 1) => {
    await hoverAt(p);
    await pointer(Array.from({ length: times }, () => [{ type: "pointerDown", button: 0 }, { type: "pointerUp", button: 0 }]).flat());
  };
  const ctrlClick = async (p: Spot) => {
    await mod(KEY.Control, true);
    await clickAt(p);
    await mod(KEY.Control, false);
  };
  const marks = () => b.eval(`Object.fromEntries(["line", "single", "focus"].map((k) => [k, [...(CSS.highlights?.get("stet-nav-" + k) ?? [])].map((r) => r.toString())]))`) as Promise<Record<"line" | "single" | "focus", string[]>>;
  // the rows the cursor of the keys is on, with the side of the diff they are drawn on
  const cursorRows = () =>
    b.eval(`[...document.querySelectorAll("diffs-container")].flatMap((c) => [...(c.shadowRoot?.querySelectorAll("[data-content] > [data-line]") ?? [])].filter((el) => (el.getAttribute("data-stet-mark") ?? "").split(" ").includes("cursor")).map((el) => ({ side: el.closest("code")?.hasAttribute("data-additions") ? "new" : el.closest("code")?.hasAttribute("data-deletions") ? "old" : "?", text: (el.textContent ?? "").trim().slice(0, 40) })))`) as Promise<
      { side: string; text: string }[]
    >;
  const note = async () => ((await b.eval(`document.querySelector(".nav-tip")?.textContent ?? null`)) ?? null) as string | null;
  const peeks = () => b.eval(`[...document.querySelectorAll(".peek")].map(p => (p.textContent ?? "").replace(/\\s+/g, " ").slice(0, 160))`) as Promise<string[]>;
  const dialog = async () => ((await b.eval(`document.querySelector(".choice") ? (document.querySelector(".choice").textContent ?? "").replace(/\\s+/g, " ").slice(0, 600) : null`)) ?? null) as string | null;
  const toasts = () => b.eval(`[...document.querySelectorAll(".toast")].map(t => (t.textContent ?? "").replace(/\\s+/g, " ").slice(0, 200))`) as Promise<string[]>;
  const search = async () => ((await b.eval(`document.querySelector("#diff-search")?.value ?? null`)) ?? null) as string | null;
  const hits = () => b.eval(`CSS.highlights?.get("stet-hit")?.size ?? 0`) as Promise<number>;
  const closeAll = async () => {
    for (let i = 0; i < 4; i++) {
      await keys(KEY.Escape);
      await sleep(120);
    }
    await sleep(400);
  };
  const same = (got: unknown, want: unknown) => JSON.stringify(got) === JSON.stringify(want);

  await b.viewport(1400, 900);
  await b.navigate(url);
  await waitFor(`document.querySelector("diffs-container")?.shadowRoot?.querySelector("[data-line]")`, 15000);
  await sleep(800);
  // every file of the version but two is new since the base: shown whole
  await b.eval(`location.hash = "#/compare/base..1"; true`);
  await waitFor(`[...document.querySelectorAll("diffs-container")].some(c => [...(c.shadowRoot?.querySelectorAll("[data-line]") ?? [])].some(el => (el.textContent ?? "").includes("import distance")))`, 15000);
  await sleep(800);
  // the rules of the marks are in every code block's shadow root: a rule of the document does not reach into one
  say(
    "the rules of the marks are inside the code blocks' shadow roots",
    await b.eval(`[...document.querySelectorAll("diffs-container")].filter((c) => c.shadowRoot?.querySelectorAll("[data-line]").length).every((c) => c.shadowRoot.querySelector("style[data-stet-nav]"))`),
  );

  // a click on the keyword a line starts with: the cursor on the line, on a word that is no name, and the code holding the keys
  const onLine = (line: string, keyword: string) => where(line, keyword);

  // 1. the line of the cursor: each name of it that gd can follow is underlined; a local and a name the line declares are not
  const twiceLine = "const twice = helper(n);";
  const edge1 = await onLine(twiceLine, "const");
  say("the line `const twice = helper(n);` is on screen", !!edge1, edge1);
  if (edge1) {
    await clickAt(edge1);
    await sleep(900);
    const m = await marks();
    // one name to follow on that line: it is underlined solid, as where gd goes from here; twice, which the line declares, and n, a parameter, are not
    say("the cursor line has one name to follow, helper, underlined solid", same(m.single, ["helper"]) && m.line.length === 0 && m.focus.length === 0, m);
    await b.screenshot(join(shots, "1-cursor-line.png"));
  }

  // 2. the pointer rests on a name: it is marked, and after a moment a note says where the definition is
  const dLine = "const d = distance(ORIGIN";
  const pDistance = await where(dLine, "distance");
  say("the line with distance(ORIGIN, …) is on screen", !!pDistance, pDistance);
  if (pDistance) {
    await hoverAt(pDistance);
    await sleep(1100);
    let m = await marks();
    let n = await note();
    say("a name under the pointer is marked as the one the keys act on, and the note says where it is defined", same(m.focus, ["distance"]) && /distance → src\/geo\.ts:6/.test(n ?? ""), { marks: m, note: n });
    say("the note says what the keys do", /gd/.test(n ?? "") && /Ctrl\+click/.test(n ?? "") && /gu/.test(n ?? ""), n);
    await b.screenshot(join(shots, "2-hover.png"));
    // a local of the function: not marked, and no note
    const pTwice = await where(dLine, "twice");
    await hoverAt(pTwice);
    await sleep(900);
    m = await marks();
    n = await note();
    say("a local under the pointer is not marked, and has no note", m.focus.length === 0 && n === null, { marks: m, note: n });
    // a definition elsewhere in the tree, found by the last step of the lookup
    const pOrigin = await where(dLine, "ORIGIN");
    await hoverAt(pOrigin);
    await sleep(900);
    m = await marks();
    n = await note();
    say("ORIGIN, not imported by the file, is marked with the place of its definition", same(m.focus, ["ORIGIN"]) && /ORIGIN → src\/util\.ts:5/.test(n ?? ""), { marks: m, note: n });
    // off the code: the mark goes
    await hoverAt(await edge(twiceLine));
    await sleep(900);
    m = await marks();
    say("the pointer off the names: nothing is marked as the one the keys act on", m.focus.length === 0 && (await note()) === null, m);
  }

  // 3. a click on a name of a line with two: gd follows the one clicked, with no question
  if (pDistance) {
    await clickAt(pDistance);
    await sleep(900);
    const m = await marks();
    say("a plain click marks the name clicked as the one the keys act on; the other name of the line keeps its dots", same(m.focus, ["distance"]) && same(m.line, ["ORIGIN"]), m);
    await b.screenshot(join(shots, "3-click.png"));
    await keys("g", "d");
    await waitFor(`document.querySelector(".peek, .choice")`);
    await sleep(800);
    const shown = await peeks();
    say("gd goes to the definition of the name clicked, asking nothing", shown.some((t) => /definition of distance/.test(t)) && !(await dialog()), shown.join(" | ") || (await dialog()) || "nothing");
    // the jump consumed the click: nothing looks chosen in its wake
    say("the jump consumed the click", (await marks()).focus.length === 0, await marks());
    await b.screenshot(join(shots, "4-gd-after-click.png"));
    await closeAll();
    say("Esc closes the preview, and the mark of the click goes", (await peeks()).length === 0 && (await marks()).focus.length === 0, await marks());
  }

  // 4. Ctrl+click in the diff, then a click and gu inside the preview
  const pImport = await where("import { distance }", "distance");
  if (pImport) {
    await ctrlClick(pImport);
    await waitFor(`[...document.querySelectorAll(".peek")].some(p => /definition of distance/.test(p.textContent ?? ""))`, 5000);
    await sleep(800);
    say("Ctrl+click on distance in the diff opens its definition", (await peeks()).some((t) => /definition of distance/.test(t)), await peeks());
    const pPoint = await where("export function distance(a: Point", "Point");
    say("the preview shows the definition, with Point in it", !!pPoint, pPoint);
    if (pPoint) {
      await clickAt(pPoint);
      await sleep(900);
      say("a click on Point inside the preview marks it", same((await marks()).focus, ["Point"]), await marks());
      await keys("g", "u");
      await sleep(1500);
      const q = await search();
      say("gu searches for the uses of Point in all files", q === "\\bPoint\\b" && (await hits()) > 0, { search: q, hits: await hits() });
      await b.screenshot(join(shots, "5-gu-from-preview.png"));
    }
    await closeAll();
  }

  // 5. gu on a line with two names, none clicked: a choice of the names
  const edgeD = await onLine(dLine, "const");
  if (edgeD) {
    await clickAt(edgeD);
    await sleep(700);
    const after = await marks();
    await keys("g", "u");
    await waitFor(`document.querySelector(".choice")`);
    await sleep(500);
    const d = await dialog();
    say(
      "gu on a line with two names asks which to search for",
      !!d && /Usages of which name\?/.test(d) && /distance · src\/geo\.ts:6/.test(d) && /ORIGIN · src\/util\.ts:5/.test(d) && !/twice/.test(d),
      { dialog: d, marks: after, toasts: await toasts(), search: await search() },
    );
    await keys(KEY.Enter);
    await sleep(1500);
    const q = await search();
    say("Enter searches for the uses of the first, distance", q === "\\bdistance\\b" && (await hits()) > 0, { search: q, hits: await hits() });
    await b.screenshot(join(shots, "6-gu-choice.png"));
    await keys(KEY.Escape);
    await sleep(300);
  }

  // 6. gd on a line with two names, none clicked: a choice of the definitions; the twice of util.ts is never among them
  // the search panel opened beside the code: the line is somewhere else on the screen now
  const edgeAgain = await onLine(dLine, "const");
  if (edgeAgain) {
    await clickAt(edgeAgain);
    await sleep(500);
    await keys("g", "d");
    await waitFor(`document.querySelector(".choice")`);
    await sleep(500);
    const d = await dialog();
    say("gd on a line with two names asks which definition", !!d && /which definition/.test(d) && /distance:/.test(d) && /ORIGIN:/.test(d) && !/twice/.test(d), d ?? "no dialog");
    await closeAll();
    const pTwice = await where(dLine, "twice");
    if (pTwice) {
      await ctrlClick(pTwice);
      await sleep(900);
      const notes = await toasts();
      say("Ctrl+click on the local says where it is declared", notes.some((t) => /twice is a local of this function, declared on line 5/.test(t)), { notes, peeks: await peeks() });
      await closeAll();
    }
  }

  // 7. a language without rules: the dialog that says so
  const edgeRuby = await onLine("def report", "def");
  if (edgeRuby) {
    await clickAt(edgeRuby);
    await sleep(500);
    await keys("g", "d");
    await waitFor(`document.querySelector(".choice")`);
    await sleep(500);
    const d = await dialog();
    say("gd on Ruby opens the dialog with the reason and what to do", !!d && /no rules for this language yet/i.test(d), { dialog: d, marks: await marks(), toasts: await toasts() });
    await closeAll();
  }

  // 8. the page of the thread: the marks and gd in the thread's code
  await b.eval(`[...document.querySelectorAll("a, button, li, div")].filter(x => x.children.length < 12 && /check what main returns/.test(x.textContent ?? "") && x.getBoundingClientRect().width > 0).pop()?.click(); true`);
  await sleep(1500);
  const inThread = await where(twiceLine, "helper");
  say("the thread's page is opened and shows the line with helper(n)", !!inThread && /thread/.test((await b.eval("location.hash")) ?? ""), await b.eval("location.hash"));
  if (inThread) {
    // the thread's code opens without a cursor: a click gives it the keys, and j puts the cursor on the thread's first line
    const edgeThread = await onLine(twiceLine, "const");
    if (edgeThread) {
      await clickAt(edgeThread);
      await sleep(400);
      await keys("j");
      await sleep(900);
      say("in the thread's code the cursor line has one name to follow, helper, underlined solid", same((await marks()).single, ["helper"]), await marks());
      // the line above declares its own names, and its parameter is one of its function: nothing to underline
      await keys("k");
      await sleep(900);
      const declared = await marks();
      say("a line that declares its own names has nothing underlined", declared.line.length === 0 && declared.single.length === 0, declared);
      await keys("j");
      await sleep(300);
    }
    await hoverAt(inThread);
    await sleep(1000);
    say("in the thread's code a name under the pointer is marked as the one the keys act on", same((await marks()).focus, ["helper"]), await marks());
    await b.screenshot(join(shots, "7-thread-marks.png"));
    await clickAt(inThread);
    await sleep(800);
    await keys("g", "d");
    await waitFor(`document.querySelector(".peek, .choice")`);
    await sleep(800);
    const shown = await peeks();
    say("gd in the thread's code opens the definition of helper", shown.some((t) => /definition of helper/.test(t)) && !(await dialog()), (shown.join(" | ") || (await dialog()) || "nothing").slice(0, 200));
    await closeAll();
  }
  // 9. a diff of two columns, on the Changes page: a click on the old side's row puts the cursor on the new side's row of that line
  await b.eval(`location.hash = "#/compare/base..1"; true`);
  await sleep(1200);
  // the line the first version changed is on both sides: the first place on screen is the old side's row
  const pHelper = await where("return helper(n) + helper(n)", "helper");
  const beside = await where("return helper(n) * 2;", "helper");
  say("a changed line is on screen on both sides", !!pHelper && !!beside && pHelper!.x < beside!.x, { old: pHelper, new: beside });
  if (pHelper) {
    await clickAt(pHelper);
    await sleep(900);
    const cur = await cursorRows();
    // the page puts the cursor on that line: on the new side's row of its block when the file is walked by blocks (as a
    // page test covers), else on the side that was clicked
    say("the click put the cursor on that line", cur.length === 1 && /helper/.test(cur[0]!.text), cur);
    const m = await marks();
    // the cursor is on that line's row on the new side: its helper is not underlined beside the strong mark on the old side
    say("a click on the old side's row marks the name clicked, and underlines nothing else", same(m.focus, ["helper"]) && m.line.length === 0, m);
    await b.screenshot(join(shots, "8-two-columns.png"));
    await keys("g", "d");
    await waitFor(`document.querySelector(".peek, .choice")`);
    await sleep(800);
    const shown = await peeks();
    say("gd follows it, asking nothing", shown.some((t) => /definition of helper/.test(t)) && !(await dialog()), shown.join(" | ") || (await dialog()) || "nothing");
    await closeAll();
  }

  // 10. the sequence of the report: helper is clicked and followed, the reader comes back, rests the pointer on
  // distance, and gd must go to distance
  await b.eval(`location.hash = "#/compare/base..1"; true`);
  await sleep(1200);
  const pClicked = await where(twiceLine, "helper");
  say("the line with helper(n) is on screen", !!pClicked, pClicked);
  if (pClicked) {
    await clickAt(pClicked);
    await sleep(900);
    // the pointer still rests on the name just clicked: it is the one the keys act on, and nothing else is underlined
    say("a click on helper marks it as the one the keys act on, and nothing else", same(await marks(), { line: [], single: [], focus: ["helper"] }), await marks());
    await keys("g", "d");
    await waitFor(`document.querySelector(".peek, .choice")`);
    await sleep(800);
    const first = await peeks();
    say("gd goes to helper", first.some((t) => /definition of helper/.test(t)) && !(await dialog()), first.join(" | ") || (await dialog()) || "nothing");
    await b.screenshot(join(shots, "9-after-the-jump.png"));
    // back to where the reader was
    await mod(KEY.Control, true);
    await keys("o");
    await mod(KEY.Control, false);
    await sleep(800);
    const back = await marks();
    say("back from the jump, nothing looks chosen: helper is only underlined, as the one name of the cursor line", (await peeks()).length === 0 && back.focus.length === 0 && back.single.includes("helper"), back);
    const pAgain = await where("const d = distance(ORIGIN", "distance");
    say("the line with distance(ORIGIN, …) is on screen", !!pAgain, pAgain);
    if (pAgain) {
      await hoverAt(pAgain);
      await sleep(1100);
      const hovered = await marks();
      say("the pointer rests on distance: that is the one the keys act on now, and helper steps back to dots", same(hovered.focus, ["distance"]) && hovered.line.includes("helper") && hovered.single.length === 0, hovered);
      await b.screenshot(join(shots, "10-pointer-over-distance.png"));
      await keys("g", "d");
      await waitFor(`document.querySelector(".peek, .choice")`);
      await sleep(800);
      const second = await peeks();
      say("gd goes to distance, not to helper", second.some((t) => /definition of distance/.test(t)) && !/definition of helper/.test(second.join(" | ")) && !(await dialog()), second.join(" | ") || (await dialog()) || "nothing");
      await closeAll();
    }
  }

  await b.close();
  code = report(0);
} catch (e) {
  say("the check ran to the end", false, (e as Error).message);
  code = report(1);
} finally {
  // the children first, then the folders: Firefox writes to its profile until it has exited
  await stopChildren();
}
process.exit(code);
