import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { constants, tmpdir } from "node:os";
import { join } from "node:path";
import type { Subprocess } from "bun";
import { Bidi, KEY } from "./bidi.ts";
import { takeTurn } from "./queue.ts";
import { card as pngCard } from "../helpers/png.ts";
import { Store } from "../../src/core/store/db.ts";
import { SIDE_FLOOR, sideCeiling } from "../../src/ui/side.ts";

const ROOT = join(import.meta.dir, "..", "..");
const CLI = join(ROOT, "src", "cli.ts");
const OUT = process.env.STET_UI_CHECK_OUT ?? join(ROOT, "perf-out");
const LIMIT_MIN = 10;
const env = { ...process.env, GIT_AUTHOR_NAME: "ui", GIT_AUTHOR_EMAIL: "ui@example.com", GIT_COMMITTER_NAME: "ui", GIT_COMMITTER_EMAIL: "ui@example.com" };

function run(cwd: string, cmd: string[], extra: Record<string, string> = {}): string {
  const r = Bun.spawnSync(cmd, { cwd, env: { ...env, ...extra } });
  if (r.exitCode !== 0) throw new Error(`${cmd.join(" ")}: ${r.stderr.toString()}`);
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

// runs at once slow each other's pages past what the checks wait for: a second run waits for the first
await takeTurn("stet-ui-check");
mkdirSync(join(OUT, "shots"), { recursive: true });
// what a run killed hard left behind: no other run is going now
for (const old of readdirSync(OUT).filter((name) => name.startsWith("ui-check-"))) rmSync(join(OUT, old), { recursive: true, force: true });
const runDir = mkdtempSync(join(OUT, "ui-check-"));
const repo = realpathSync(mkdtempSync(join(tmpdir(), "stet-ui-")));
let server: Subprocess<"ignore", "pipe", "ignore"> | undefined;
let firefox: Subprocess<"ignore", "ignore", "pipe"> | undefined;
// Firefox writes to its profile until it has exited, so the folder goes after that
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
  rmSync(repo, { recursive: true, force: true });
  rmSync(runDir, { recursive: true, force: true });
});
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => void stopChildren().then(() => process.exit(128 + constants.signals[signal])));

const checks: [string, boolean, unknown][] = [];
const check = (name: string, ok: boolean, detail: unknown) => checks.push([name, ok, detail]);
const report = () => {
  let failed = 0;
  for (const [name, ok, detail] of checks) {
    if (!ok) failed++;
    console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `: ${JSON.stringify(detail)}`}`);
  }
  return failed;
};
let timedOut = false;
setTimeout(async () => {
  timedOut = true;
  check(`the run ends within ${LIMIT_MIN} minutes`, false, { after: checks.at(-1)?.[0] ?? null });
  report();
  await stopChildren();
  process.exit(1);
}, LIMIT_MIN * 60_000).unref();

mkdirSync(join(repo, "src"));
const cache = (lines: string[]) => writeFileSync(join(repo, "src/Cache.kt"), lines.join("\n") + "\n");
const big = (edits: Record<number, string>) =>
  writeFileSync(join(repo, "src/Zbig.kt"), Array.from({ length: 120 }, (_, i) => edits[i + 1] ?? `val line${i + 1} = ${i + 1}`).join("\n") + "\n");
const test = (lines: string[]) => { mkdirSync(join(repo, "src/test"), { recursive: true }); writeFileSync(join(repo, "src/test/CacheTest.kt"), lines.join("\n") + "\n"); };
const long = `    // ${"a very long comment that does not fit the width of the diff at all ".repeat(4)}`;
const base = ["package demo", "", "class Cache {", "    private val map = HashMap<String, String>()", "", "    fun get(key: String): String? = map[key]", "", "    fun put(key: String, value: String) {", "        map[key] = value", "    }", "}"];
run(repo, ["git", "init", "-q", "-b", "main"]);
cache(base);
big({});
writeFileSync(join(repo, "src/Legacy.kt"), ["package demo", "", "fun legacy() = 0", "", "fun legacyToo() = 1"].join("\n") + "\n");
run(repo, ["git", "add", "-A"]);
run(repo, ["git", "commit", "-q", "-m", "base"]);
cache(base.map((l, i) => (i === 3 ? "    private val map = HashMap<String, String>(16)" : i === 8 ? `        map[key] = value\n        map[key] = value\n${long}` : l)));
big({ 10: "val line10 = 1000", 100: "val line100 = 100000" });
test(["class CacheTest {", "    @Test fun put() = assertEquals(1, 1)", "}"]);
run(repo, ["git", "add", "-A"]);
run(repo, ["bun", CLI, "init", "--staged", "--json"]);
run(repo, ["bun", CLI, "version", "create", "--json"]);
const threadAt = (line: number, body: string) =>
  JSON.parse(run(repo, ["bun", CLI, "comment", "add", "--file", "src/Zbig.kt", "--range", `${line}-${line}`, "--at", "1", "--body", body, "--as", "reviewer", "--json"])).id as number;
const t10 = threadAt(10, "why 1000?");
const t100 = threadAt(100, "why 100000?");
cache(base.map((l, i) => (i === 3 ? "    private val map = HashMap<String, String>(16)" : l)));
big({ 10: "val line10 = TEN_V2", 100: "val line100 = HUNDRED_V2" });
test(["class CacheTest {", "    @Test fun put() = assertEquals(2, 1)", "}"]);
writeFileSync(join(repo, "src/a<img src=x onerror=window.__pwned=1>.kt"), "val evil = 1\n");
run(repo, ["git", "add", "-A"]);
run(repo, ["bun", CLI, "version", "create", "--json"]);

const serve = () => Bun.spawn(["bun", CLI, "serve", "--json"], { cwd: repo, env: { ...env, STET_WATCH_MS: "500" }, stdout: "pipe", stderr: "ignore" });
server = serve();
const url = JSON.parse(await firstMatch(server.stdout, /^(\{.*\})$/m, 20_000)).url as string;
const prof = join(runDir, "prof");
mkdirSync(prof);
// lets the page read the clipboard without a paste prompt, to check what "Copy link" put there
writeFileSync(join(prof, "user.js"), `user_pref("dom.events.testing.asyncClipboard", true);\n`);
firefox = Bun.spawn(["firefox", "--headless", "--no-remote", "--profile", prof, "--remote-debugging-port=0"], { stdout: "ignore", stderr: "pipe" });

try {
  const ws = await firstMatch(firefox.stderr, /WebDriver BiDi listening on (ws:\/\/\S+)/, 30_000);
  const b = await Bidi.connect(`${ws}/session`);
  const sleep = (ms: number) => b.eval(`new Promise(r => setTimeout(r, ${ms}))`);
  const pointer = (actions: unknown[]) => b.send("input.performActions", { context: b.context, actions: [{ type: "pointer", id: "mouse", parameters: { pointerType: "mouse" }, actions }] });
  const keys = (...ks: string[]) => b.send("input.performActions", { context: b.context, actions: [{ type: "key", id: "kbd", actions: ks.flatMap((k) => [{ type: "keyDown", value: k }, { type: "keyUp", value: k }]) }] });
  const chord = (mods: string[], key: string) => b.send("input.performActions", { context: b.context, actions: [{ type: "key", id: "kbd", actions: [...mods.map((m) => ({ type: "keyDown", value: m })), { type: "keyDown", value: key }, { type: "keyUp", value: key }, ...mods.map((m) => ({ type: "keyUp", value: m }))] }] });
  const shadow = `document.querySelector(".codeview-host diffs-container").shadowRoot`;
  const lines = () => b.eval(`[...document.querySelector(".codeview-host diffs-container")?.shadowRoot?.querySelectorAll("[data-column-number]") ?? []].map(e => +e.getAttribute("data-column-number"))`) as Promise<number[]>;
  const cell = (n: number) => b.eval(`(() => { const el = [...${shadow}.querySelectorAll("[data-column-number='${n}']")].pop(); const r = el.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`) as Promise<{ x: number; y: number }>;
  const plus = () => b.eval(`(() => { const btn = ${shadow}.querySelector("button"); const r = btn?.getBoundingClientRect(); return r && r.width ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null; })()`) as Promise<{ x: number; y: number } | null>;
  const composer = () => b.eval(`document.querySelector(".codeview-host .new-thread .note")?.textContent ?? null`) as Promise<string | null>;
  const rect = (sel: string) => b.eval(`(() => { const r = document.querySelector(${JSON.stringify(sel)})?.getBoundingClientRect(); return r ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), top: Math.round(r.top) } : null; })()`) as Promise<{ x: number; y: number; top: number } | null>;
  // a click by where an element is: once a change of view has faded in, the page under it no longer moves
  const click = async (sel: string) => {
    await waitFor(`!document.querySelector(".view-fade")`, 2000);
    const r = await rect(sel);
    if (!r) return false;
    await pointer([{ type: "pointerMove", x: r.x, y: r.y }, { type: "pointerDown", button: 0 }, { type: "pointerUp", button: 0 }]);
    return true;
  };
  const cancel = async () => {
    await b.eval(`(() => { [...document.querySelectorAll(".new-thread button")].find(x => x.textContent === "Cancel")?.click(); return true; })()`);
    await sleep(200);
  };
  const waitFor = (expr: string, ms = 5000) => b.eval(`new Promise(r => { const end = Date.now() + ${ms}; const t = () => { let v; try { v = ${expr}; } catch { v = null; } if (v || Date.now() > end) r(v ?? null); else setTimeout(t, 50); }; t(); })`);
  const csp = `window.__csp = []; document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(e.violatedDirective + " " + e.blockedURI)); true`;
  const codeText = () => b.eval(`[...document.querySelectorAll(".code-area diffs-container")].map(c => c.shadowRoot.textContent).join("\\n")`) as Promise<string>;
  try {
    await b.viewport(1400, 900);
    await b.navigate(url);
    await b.eval(csp);
    await waitFor(`document.querySelector(".codeview-host diffs-container")?.shadowRoot?.querySelector("[data-column-number]")`, 15000);
    await sleep(800);
    check("landing opens the compare of the latest version", (await b.eval("location.hash")) === "#/compare/1..2", await b.eval("location.hash"));

    await keys(" ", " ");
    await waitFor(`document.activeElement?.matches(".picker input")`);
    await keys(..."сфсруюле");
    const foundFile = await waitFor(`document.querySelector(".picker input")?.value === "сфсруюле" && document.querySelector(".picker li.on .file-name")?.textContent === "Cache.kt"`);
    check("Space Space finds Cache.kt typed on a Russian keyboard", foundFile === true, foundFile);
    await keys(KEY.Escape);

    await b.eval(`location.hash = "#/compare/base..1"; true`);
    await sleep(1500);
    const shown = await lines();
    check("switching versions redraws the code", shown.includes(4) && shown.includes(1), shown.slice(0, 12));
    const overflow = () => b.eval(`${shadow}.querySelector("[data-overflow]")?.getAttribute("data-overflow")`);
    check("long lines wrap by default", (await overflow()) === "wrap", await overflow());
    await keys("w");
    await sleep(800);
    check("w turns wrapping off", (await overflow()) === "scroll", await overflow());
    await keys("w");
    await sleep(800);

    const c4 = await cell(4);
    await pointer([{ type: "pointerMove", x: c4.x + 30, y: c4.y }, { type: "pointerMove", x: c4.x, y: c4.y }]);
    await sleep(300);
    const p = await plus();
    check("hovering a line shows the + button", p !== null, p);
    if (p) {
      await pointer([{ type: "pointerMove", x: p.x, y: p.y }, { type: "pointerDown", button: 0 }, { type: "pointerUp", button: 0 }]);
      await sleep(500);
      const c = await composer();
      check("clicking + opens a comment box on that line", c?.includes("lines 4") ?? false, c);
      const box = await rect(".codeview-host .new-thread");
      const line4 = await cell(4);
      check("the comment box opens right under the line, inside the diff", !!box && box.top > line4.y && box.top - line4.y < 60, { box, line4 });
      const focused = await b.eval(`document.activeElement?.tagName === "TEXTAREA" && !!document.activeElement.closest(".codeview-host")`);
      check("the comment box takes the keyboard focus", focused === true, focused);
      await keys("h", "i", "j", "k");
      const typed = await b.eval(`document.querySelector(".codeview-host .new-thread textarea")?.value`);
      check("typing goes into the box, not to the diff or the hotkeys", typed === "hijk", typed);
      await b.screenshot(join(OUT, "shots", "ui-check-inline.png"));
      await cancel();
    }

    const c6 = await cell(6);
    const c8 = await cell(8);
    await pointer([{ type: "pointerMove", x: c6.x, y: c6.y }]);
    await sleep(300);
    const p2 = await plus();
    if (p2) {
      await pointer([{ type: "pointerMove", x: p2.x, y: p2.y }, { type: "pointerDown", button: 0 }, { type: "pointerMove", x: p2.x, y: c8.y, duration: 150 }, { type: "pointerUp", button: 0 }]);
      await sleep(500);
    }
    const dragged = await composer();
    check("dragging from + selects a range", dragged?.includes("lines 6–8") ?? false, dragged);
    await cancel();

    const c9 = await cell(9);
    const c10 = await cell(10);
    await pointer([{ type: "pointerMove", x: c9.x, y: c9.y }, { type: "pointerDown", button: 0 }, { type: "pointerMove", x: c10.x, y: c10.y, duration: 100 }, { type: "pointerUp", button: 0 }]);
    await sleep(500);
    const selected = await composer();
    check("dragging over line numbers selects a range", selected?.includes("lines 9–10") ?? false, selected);
    await b.eval(`(() => { const ta = document.querySelector(".codeview-host .new-thread textarea"); ta.value = "duplicate write"; ta.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
    await b.navigate(url.replace("#", "#/compare/base..1&"));
    await b.eval(`location.hash = "#/compare/base..1"; true`);
    await b.eval(csp);
    const restored = await waitFor(`document.querySelector(".codeview-host .new-thread textarea")?.value`, 8000);
    check("an unsent comment survives a reload", restored === "duplicate write", restored);
    const saved = await b.eval(`(() => { const ta = document.querySelector(".codeview-host .new-thread textarea"); ta?.focus(); return !!ta; })()`);
    await chord([KEY.Control], "s");
    await sleep(1000);
    const annotated = await b.eval(`document.querySelector(".codeview-host .thread-mini")?.textContent ?? null`);
    check("Ctrl+S in the comment box saves the draft, and it appears on the diff", saved && (annotated?.includes("duplicate write") ?? false), annotated);
    const bar = await b.eval(`document.querySelector(".draft-bar")?.textContent ?? null`);
    check("a bar says the draft is not sent yet", bar?.includes("1 draft") ?? false, bar);
    await b.screenshot(join(OUT, "shots", "ui-check-compare.png"));

    await b.eval(`location.hash = "#/compare/1..2"; true`);
    // base..1 shows both threads too: ]t on it before 1..2 is drawn steps through the other diff
    await waitFor(`[...document.querySelectorAll(".codeview-host diffs-container")].some(c => c.shadowRoot.textContent.includes("HUNDRED_V2")) && document.querySelectorAll(".codeview-host .thread-mini").length >= 2 && !document.querySelector(".view-fade")`, 8000);
    const focusedThread = `(document.querySelector(".codeview-host .thread-mini.focused")?.dataset.thread ?? null)`;
    const focusedOn = async (id: number) => ((await waitFor(`${focusedThread} === "${id}"`, 3000)) ? String(id) : await b.eval(focusedThread));
    await keys("]", "t");
    const first = await focusedOn(t10);
    await keys("]", "t");
    const second = await focusedOn(t100);
    check("]t steps through the threads on the diff", first === String(t10) && second === String(t100), { first, second });
    await keys(KEY.Enter);
    await waitFor(`location.hash === "#/thread/${t100}"`, 3000);
    check("Enter opens the highlighted thread", (await b.eval("location.hash")) === `#/thread/${t100}`, await b.eval("location.hash"));

    await waitFor(`document.querySelector(".code-area diffs-container")?.shadowRoot?.textContent.includes("HUNDRED_V2")`, 8000);
    const at100 = await codeText();
    check("a thread's diff shows its own lines", at100.includes("HUNDRED_V2") && !at100.includes("TEN_V2"), at100.slice(0, 200));
    await keys("k");
    await waitFor(`location.hash === "#/thread/${t10}" && document.querySelector(".code-area diffs-container")?.shadowRoot?.textContent.includes("TEN_V2")`, 8000);
    const at10 = await codeText();
    check("k goes to the previous thread, and its diff shows its own lines", at10.includes("TEN_V2") && !at10.includes("HUNDRED_V2"), at10.slice(0, 200));
    const area = `document.querySelector(".code-area diffs-container").shadowRoot`;
    const a12 = (await b.eval(`(() => { const el = [...${area}.querySelectorAll("[data-column-number='12']")].pop(); const r = el.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`)) as { x: number; y: number };
    await pointer([{ type: "pointerMove", x: a12.x + 30, y: a12.y }, { type: "pointerMove", x: a12.x, y: a12.y }]);
    await sleep(300);
    const areaPlus = (await b.eval(`(() => { const btn = ${area}.querySelector("button"); const r = btn?.getBoundingClientRect(); return r && r.width ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null; })()`)) as { x: number; y: number } | null;
    if (areaPlus) await pointer([{ type: "pointerMove", x: areaPlus.x, y: areaPlus.y }, { type: "pointerDown", button: 0 }, { type: "pointerUp", button: 0 }]);
    await sleep(500);
    const hereBox = await b.eval(`document.querySelector(".code-area .new-thread .note")?.textContent ?? null`);
    check("in a thread's diff, + on another line opens a new-thread box there", hereBox?.includes("lines 12") ?? false, hereBox);
    await keys("o", "k");
    await chord([KEY.Control], "s");
    const savedHere = await waitFor(`document.querySelector(".toast")?.textContent.startsWith("draft #") ? document.querySelector(".toast").textContent : null`, 5000);
    const stillHere = await b.eval("location.hash");
    check("Ctrl+S saves it as a new draft thread and keeps you in the thread", !!savedHere && stillHere === `#/thread/${t10}`, { savedHere, stillHere });
    const neighbour = await waitFor(`(() => { const all = [...document.querySelectorAll(".code-area .thread-mini")].map(x => x.textContent); return all.some(x => x.includes("ok")) ? all : null; })()`, 6000);
    check("the thread's code shows other threads on the lines it shows (the one just written), not threads further away", !!neighbour && !neighbour.some((x: string) => x.includes("100000")), neighbour);
    await b.screenshot(join(OUT, "shots", "ui-check-thread.png"));

    // the Changes page's comment layer on a thread's code: a drag over the line numbers, and the keys while the code has the focus
    const num = (n: number) => b.eval(`(() => { const el = [...${area}.querySelectorAll("[data-column-number='${n}']")].pop(); const r = el.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`) as Promise<{ x: number; y: number }>;
    const n13 = await num(13);
    const n14 = await num(14);
    await pointer([{ type: "pointerMove", x: n13.x + 40, y: n13.y }, { type: "pointerMove", x: n13.x, y: n13.y }, { type: "pointerDown", button: 0 }, { type: "pointerMove", x: n13.x, y: (n13.y + n14.y) / 2 }, { type: "pointerMove", x: n14.x, y: n14.y }, { type: "pointerUp", button: 0 }]);
    const dragBox = (await waitFor(`document.querySelector(".code-area .new-thread .note")?.textContent ?? null`, 3000)) as string | null;
    const dragCursor = await b.eval(`[...${area}.querySelectorAll("[data-content] > [data-stet-mark~=cursor]")].map(e => +e.getAttribute("data-line"))`);
    await click(".code-area .new-thread .quote-lines");
    const quotedLines = (await waitFor(`(() => { const t = document.querySelector(".thread-msgs textarea")?.value ?? ""; return t.includes("Zbig.kt:13-14") ? t : null; })()`, 3000)) as string | null;
    const quoteClosed = await b.eval(`!document.querySelector(".code-area .new-thread")`);
    check(
      "on a thread page a drag over the line numbers opens the Changes page's comment box, the cursor on the last line; ❝ Quote in reply puts the lines into the reply instead",
      !!dragBox?.includes("src/Zbig.kt (v2) · lines 13–14") && !!dragBox?.includes("Copy link") && dragCursor.includes(14) && !!quotedLines?.includes("val line13 = 13") && quoteClosed === true,
      { dragBox, dragCursor, quotedLines, quoteClosed },
    );
    await b.eval(`document.querySelector(".thread-msgs textarea").scrollIntoView({ block: "center", behavior: "instant" }); true`);
    await click(".thread-msgs textarea");
    await b.eval(`(() => { const ta = document.querySelector(".thread-msgs textarea"); ta.value = ""; ta.dispatchEvent(new Event("input", { bubbles: true })); ta.blur(); return true; })()`);
    const offCode = await waitFor(`!document.querySelector(".code-area").classList.contains("code-focus")`, 2000);
    await keys("V", "j", "i");
    const keyBox = (await waitFor(`document.querySelector(".code-area .new-thread .note")?.textContent ?? null`, 3000)) as string | null;
    check("a click outside the code (here the reply box) takes the keys off it; V takes them back from the cursor, j selects the next line too and i opens the box on both", offCode === true && !!keyBox?.includes("lines 14–15"), { offCode, keyBox });
    await keys(KEY.Escape, KEY.Escape);
    const boxClosed = await waitFor(`!document.querySelector(".code-area .new-thread")`, 2000);
    await keys(KEY.Escape);
    const codeLeft = await waitFor(`!document.querySelector(".code-area").classList.contains("code-focus")`, 2000);
    await keys("j");
    const nextThread = (await waitFor(`location.hash !== "#/thread/${t10}" ? location.hash : null`, 5000)) as string | null;
    await keys("k");
    const prevThread = await waitFor(`location.hash === "#/thread/${t10}" && document.querySelector(".code-area diffs-container")?.shadowRoot?.textContent.includes("TEN_V2")`, 8000);
    check(
      "Esc leaves the box's text, closes the box, then leaves the code; after that j and k go from thread to thread again",
      boxClosed === true && codeLeft === true && !!nextThread?.startsWith("#/thread/") && prevThread === true,
      { boxClosed, codeLeft, nextThread, prevThread },
    );
    await sleep(500);

    await keys(KEY.Escape);
    await waitFor(`location.hash === "#/compare/1..2" && ${focusedThread} === "${t10}"`, 5000);
    const back = await b.eval("location.hash");
    const focusedBack = await b.eval(focusedThread);
    check("Esc goes back to the same compare, at the thread you came from", back === "#/compare/1..2" && focusedBack === String(t10), { back, focusedBack });

    await keys("S");
    await waitFor(`location.hash === "#/drafts"`, 3000);
    check("S opens the drafts page first", (await b.eval("location.hash")) === "#/drafts", await b.eval("location.hash"));
    await keys("S");
    await waitFor(`location.hash === "#/compare/1..2" && !document.querySelector(".draft-bar")`, 5000);
    const after = await b.eval(`({ hash: location.hash, bar: !!document.querySelector(".draft-bar") })`);
    check("S on the drafts page submits and returns to the compare", after.hash === "#/compare/1..2" && after.bar === false, after);

    await keys("S");
    await waitFor(`location.hash === "#/drafts" && document.querySelector(".drafts .submit-actions")`, 3000);
    const actions = await b.eval(`[...document.querySelectorAll(".drafts .submit-actions button")].map(x => [x.textContent, x.disabled])`);
    await keys("S");
    const asked = await waitFor(`document.querySelector(".choice h3")?.textContent ?? null`, 3000);
    await sleep(200);
    const offered = await b.eval(`({ options: [...document.querySelectorAll(".choice button")].map(x => x.textContent), focused: document.activeElement?.textContent ?? null })`);
    await b.screenshot(join(OUT, "shots", "ui-check-approve.png"));
    await keys(KEY.Escape);
    const cancelled = await waitFor(`!document.querySelector(".choice") && !document.querySelector("header .verdict")`, 2000);
    await keys("S");
    await waitFor(`document.querySelector(".choice")`, 3000);
    await sleep(200);
    await keys(KEY.Enter);
    const approved = await waitFor(`document.querySelector("header .verdict")?.textContent ?? null`, 5000);
    // the page goes back to the compare once the approval is in, after the header has it
    await waitFor(`location.hash === "#/compare/1..2"`, 5000);
    const approvedAt = await b.eval(`({ hash: location.hash, toast: document.querySelector(".toast")?.textContent ?? null })`);
    await b.screenshot(join(OUT, "shots", "ui-check-approved.png"));
    check(
      "with no drafts, S on the drafts page approves: open threads ask first (Esc cancels), Enter on “Approve anyway” approves, the header says so",
      actions[0]?.[1] === true && /Approve v2/.test(actions[1]?.[0] ?? "") && /threads still open/.test(asked ?? "") && offered.focused === "Approve anyway" &&
        offered.options.join("|") === "Approve anyway|Resolve all and approve|Cancel" && cancelled === true && approved === "✓ approved at v2" &&
        approvedAt.hash === "#/compare/1..2" && /^approved v2/.test(approvedAt.toast ?? ""),
      { actions, asked, offered, cancelled, approved, approvedAt },
    );

    await b.eval(`location.hash = "#/thread/${t10}"; true`);
    await waitFor(`document.querySelector(".detail-head .tid")?.textContent === "#${t10}"`, 8000);
    await keys("x");
    const closed = await waitFor(`[...document.querySelectorAll(".head-actions button")].some(x => x.textContent === "Reopen")`, 5000);
    check("x resolves in one keypress", closed === true, closed);
    await b.eval(`(() => { const s = document.querySelector(".head-actions select"); if (!s) return false; s.value = "wontfix"; s.dispatchEvent(new Event("change", { bubbles: true })); return true; })()`);
    const reason = await waitFor(`[...document.querySelectorAll(".head-badges .badge")].map(x => x.textContent).find(x => x === "✓ resolved: wontfix")`, 5000);
    check("a reason can be added afterwards", reason === "✓ resolved: wontfix", reason);
    await keys(KEY.Escape);
    await waitFor(`document.querySelectorAll(".codeview-host .thread-mini").length >= 1`, 8000);
    await sleep(500);
    const visible = await b.eval(`[...document.querySelectorAll(".codeview-host .thread-mini")].map(x => x.dataset.thread)`);
    const toggle = await b.eval(`[...document.querySelectorAll(".compare .note .link")].find(x => x.textContent.includes("resolved"))?.textContent ?? null`);
    check("a resolved thread leaves the compare, with a switch to show it", !visible.includes(String(t10)) && (toggle?.includes("1 resolved hidden") ?? false), { visible, toggle });
    await b.eval(`[...document.querySelectorAll(".compare .note .link")].find(x => x.textContent.includes("resolved")).click(); true`);
    await sleep(800);
    const withResolved = await b.eval(`[...document.querySelectorAll(".codeview-host .thread-mini")].map(x => x.dataset.thread)`);
    check("show resolved brings it back", withResolved.includes(String(t10)), withResolved);
    await b.eval(`location.hash = "#/thread/${t10}"; true`);
    await waitFor(`[...document.querySelectorAll(".head-actions button")].some(x => x.textContent === "Reopen")`, 8000);
    await keys("X");
    const reopened = await waitFor(`[...document.querySelectorAll(".head-actions button")].some(x => x.textContent === "Resolve")`, 5000);
    check("X reopens it", reopened === true, reopened);

    await b.eval(`location.hash = "#/compare/1..2"; true`);
    await waitFor(`document.querySelectorAll(".codeview-host .thread-mini").length >= 2`, 8000);
    const tr = JSON.parse(run(repo, ["bun", CLI, "comment", "add", "--file", "src/Zbig.kt", "--range", "98-101", "--at", "2", "--body", "range thread <img src=x onerror=window.__pwned=2>", "--as", "reviewer", "--json"])).id as number;
    await waitFor(`!!document.querySelector('.codeview-host .thread-mini[data-thread="${tr}"]')`, 8000);
    await sleep(500);
    const zbig = `[...document.querySelectorAll(".codeview-host diffs-container")].find(c => c.shadowRoot.textContent.includes("HUNDRED_V2")).shadowRoot`;
    const marked = (tag: string) => b.eval(`[...${zbig}.querySelectorAll('code[data-additions] [data-content] > [data-stet-mark~="${tag}"]')].map(e => +e.getAttribute("data-line"))`) as Promise<number[]>;
    // back on the compare, the thread in focus is in the spotlight for a moment, and the others dimmed
    const ranged = [...(await marked("thread")), ...(await marked("dim"))];
    check("every line of a multi-line thread is highlighted on the compare", [98, 99, 100, 101].every((n) => ranged.includes(n)), ranged);
    await b.eval(`document.querySelector('.codeview-host .thread-mini[data-thread="${tr}"]')?.scrollIntoView({ block: "center" }); true`);
    await sleep(400);
    const card = await rect(`.codeview-host .thread-mini[data-thread="${tr}"]`);
    if (card) await pointer([{ type: "pointerMove", x: card.x, y: card.y }]);
    await sleep(300);
    const focusedRange = { spot: await marked("spot"), dim: await marked("dim"), others: await b.eval(`[...document.querySelectorAll(".codeview-host .thread-mini.dim")].map(e => +e.dataset.thread)`) };
    await b.screenshot(join(OUT, "shots", "ui-check-range.png"));
    check(
      "hovering the thread card marks its lines in its own colour and dims the other thread there, its card too",
      JSON.stringify(focusedRange.spot) === "[98,99,100,101]" && focusedRange.dim.includes(100) && focusedRange.others.includes(t100) && !focusedRange.others.includes(tr),
      focusedRange,
    );
    await pointer([{ type: "pointerMove", x: 5, y: 5 }]);

    await chord([KEY.Control], "f");
    await sleep(400);
    const searchFocused = await b.eval(`document.activeElement?.id === "diff-search"`);
    check("Ctrl+F on the compare opens the diff search", searchFocused === true, await b.eval(`document.activeElement?.outerHTML?.slice(0, 80)`));
    await keys(..."HUNDRED".split(""));
    await waitFor(`document.querySelectorAll(".search .hit").length === 1`, 4000);
    await keys(KEY.Enter);
    await sleep(800);
    await b.screenshot(join(OUT, "shots", "ui-check-search.png"));
    const hit = await b.eval(`({ lines: [...${zbig}.querySelectorAll('[data-content] > [data-stet-mark~="hit-current"]')].map(e => +e.getAttribute("data-line")), words: CSS.highlights?.get("stet-hit-current")?.size ?? -1, label: document.querySelector(".search .side-head.subtle")?.textContent ?? "", snippet: document.querySelector(".search .hit.current .snip.match mark")?.textContent ?? null })`);
    check("Enter jumps to the match: the line is outlined, the word highlighted, the snippet shown", hit.lines.includes(100) && hit.words >= 1 && hit.label.startsWith("1 of 1") && hit.snippet === "HUNDRED", hit);
    await b.eval(`document.querySelector(".search-head .btn[title='regular expression']").click(); true`);
    await b.eval(`(() => { const i = document.getElementById("diff-search"); i.focus(); i.value = "HUNDRED|HashMap"; i.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
    await waitFor(`document.querySelectorAll(".search .hit-file").length === 2`, 4000);
    await keys(KEY.Enter);
    await sleep(600);
    await chord([KEY.Shift], KEY.Enter);
    await sleep(900);
    const wrapped = await b.eval(`(() => { const row = ${zbig}.querySelector('[data-content] > [data-stet-mark~="hit-current"]'); const host = document.querySelector(".codeview-host").getBoundingClientRect(); const r = row?.getBoundingClientRect(); return { line: row ? +row.getAttribute("data-line") : null, inView: !!r && r.top >= host.top && r.bottom <= host.bottom }; })()`);
    check("Shift+Enter wraps to the last match, in another file, and scrolls it into view", wrapped.line === 100 && wrapped.inView, wrapped);

    const hitInView = () => b.eval(`(() => { const row = ${zbig}.querySelector('[data-content] > [data-stet-mark~="hit-current"]'); const host = document.querySelector(".codeview-host").getBoundingClientRect(); const r = row?.getBoundingClientRect(); return !!r && r.top >= host.top && r.bottom <= host.bottom; })()`);
    const clickAway = async (sel: string) => {
      await b.eval(`document.querySelector(".codeview-host").scrollTop = 0; true`);
      await sleep(500);
      const away = await hitInView();
      const r = await rect(sel);
      if (r) await pointer([{ type: "pointerMove", x: r.x, y: r.y }, { type: "pointerDown", button: 0 }, { type: "pointerUp", button: 0 }]);
      await sleep(900);
      return { away, found: !!r, back: await hitInView() };
    };
    const viaContext = await clickAway(".search .hit.current a.snip:not(.match)");
    const viaHead = await clickAway(".search .hit-file h4 .file-name");
    check("a click on a line around a match, or on the file name, scrolls the diff back to the match", !viaContext.away && viaContext.found && viaContext.back && viaHead.found && viaHead.back, { viaContext, viaHead });

    await b.eval(`[...document.querySelectorAll(".search-scope button")].find(x => x.textContent === "in all files").click(); true`);
    await b.eval(`(() => { const i = document.getElementById("diff-search"); i.focus(); i.value = "line50 = 50|HUNDRED"; i.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
    await waitFor(`[...document.querySelectorAll(".search .snip.match .no")].some(x => x.textContent === "50")`, 6000);
    const fileHits = await b.eval(`[...document.querySelectorAll(".search .snip.match")].map(x => x.querySelector(".sign").textContent + x.querySelector(".no").textContent)`);
    check("search in all files finds unchanged lines too, and marks which are in the diff", fileHits.includes("↗50") && fileHits.includes("±100"), fileHits);
    await keys(KEY.Enter);
    await sleep(1200);
    const peeked = await b.eval(`(() => { const p = document.querySelector(".compare .peek"); const c = p?.querySelector("diffs-container"); return { open: !!p, current: c ? [...c.shadowRoot.querySelectorAll('[data-content] > [data-stet-mark~="hit-current"]')].map(e => +e.getAttribute("data-line")) : [] }; })()`);
    check("a match outside the diff opens that file at the line", peeked.open && peeked.current.includes(50), peeked);
    await b.screenshot(join(OUT, "shots", "ui-check-peek.png"));
    await keys(KEY.Enter);
    await sleep(1000);
    const inDiff = await b.eval(`({ peek: !!document.querySelector(".compare .peek"), lines: [...${zbig}.querySelectorAll('[data-content] > [data-stet-mark~="hit-current"]')].map(e => +e.getAttribute("data-line")) })`);
    check("a match inside the diff closes the preview and jumps into the diff", !inDiff.peek && inDiff.lines.includes(100), inDiff);
    await chord([KEY.Shift], KEY.Enter);
    await sleep(800);
    await keys(KEY.Escape);
    await sleep(300);
    check("Esc closes the preview", (await b.eval(`!document.querySelector(".compare .peek")`)) === true, null);

    const nameAt = `(() => { const walker = document.createTreeWalker(${zbig}, 4); for (let n = walker.nextNode(); n; n = walker.nextNode()) { const i = n.nodeValue.indexOf("HUNDRED_V2"); if (i < 0 || !n.parentElement.closest("[data-additions]")) continue; const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 10); const b = r.getBoundingClientRect(); return { el: n.parentElement, x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) }; } return null; })()`;
    await b.eval(`${nameAt}?.el.scrollIntoView({ block: "center" }); true`);
    await sleep(600);
    await b.eval(`(() => { const i = document.getElementById("diff-search"); i.value = ""; i.dispatchEvent(new Event("input", { bubbles: true })); i.blur(); window.getSelection().removeAllRanges(); return true; })()`);
    const onChanges = await b.eval(`(() => { const p = ${nameAt}; return p && { x: p.x, y: p.y }; })()`);
    if (onChanges) await pointer([{ type: "pointerMove", x: onChanges.x, y: onChanges.y }, { type: "pointerDown", button: 0 }, { type: "pointerUp", button: 0 }, { type: "pointerDown", button: 0 }, { type: "pointerUp", button: 0 }]);
    const changesSearch = await waitFor(`document.getElementById("diff-search")?.value || null`, 5000);
    check("on the Changes page too, a double-click on a name finds where it is used", changesSearch === "\\bHUNDRED_V2\\b", { onChanges, changesSearch });
    await b.eval(`(() => { const i = document.getElementById("diff-search"); i.value = ""; i.dispatchEvent(new Event("input", { bubbles: true })); window.getSelection().removeAllRanges(); return true; })()`);

    await b.eval(`[...document.querySelectorAll(".side-tabs button")].find(x => x.textContent.startsWith("Files")).click(); true`);
    await sleep(400);
    const fileRowsNow = () => b.eval(`[...document.querySelectorAll(".file-row")].map(r => ({ name: r.querySelector(".file-name").textContent, active: r.classList.contains("active"), kept: r.querySelector(".kept")?.title ?? null }))`) as Promise<{ name: string; active: boolean; kept: string | null }[]>;
    const listed = await fileRowsNow();
    check("Files lists the diff; a test that changes an assertion stays in the list, with the reason", listed.length === 4 && listed.find((r) => r.name === "CacheTest.kt")?.kept === "1 test line removed or changed", listed);
    await click(".file-row .file-link");
    await sleep(900);
    const atTop = (await fileRowsNow()).find((r) => r.active)?.name;
    const host = await rect(".codeview-host");
    await b.send("input.performActions", { context: b.context, actions: [{ type: "wheel", id: "wheel", actions: [{ type: "scroll", x: host!.x, y: host!.y, deltaX: 0, deltaY: 20000 }] }] });
    await sleep(900);
    const atBottom = (await fileRowsNow()).find((r) => r.active)?.name;
    check("scrolling the diff moves the active file in the list", atTop === "Cache.kt" && atBottom === "CacheTest.kt", { atTop, atBottom });

    await b.eval(`document.querySelector(".file-row input[type=checkbox]").click(); true`);
    await click(".file-row .file-link");
    await sleep(900);
    const collapsed = await b.eval(`(() => { const c = [...document.querySelectorAll(".codeview-host diffs-container")].find(c => c.shadowRoot.textContent.includes("Cache.kt") && !c.shadowRoot.textContent.includes("CacheTest")); return { lines: c ? c.shadowRoot.querySelectorAll("[data-column-number]").length : -1, head: document.querySelector(".file-list .side-head")?.textContent ?? "" }; })()`);
    check("marking a file viewed collapses it and counts it", collapsed.lines === 0 && collapsed.head.includes("1/4 viewed"), collapsed);

    await b.eval(`location.hash = "#/compare/base..1"; true`);
    // the footer follows the new range before the diff does: wait for the diff of base..1 (v2's HUNDRED_V2 gone)
    await waitFor(`document.querySelector(".codeview-footer")?.textContent.includes("show 1 test file") && !document.querySelector(".view-fade") && [...document.querySelectorAll(".codeview-host diffs-container")].every(c => !c.shadowRoot.textContent.includes("HUNDRED_V2"))`, 8000);
    const names = () => b.eval(`[...document.querySelectorAll(".codeview-host diffs-container")].map(c => c.shadowRoot.textContent.includes("CacheTest.kt"))`) as Promise<boolean[]>;
    const before = await names();
    await b.eval(`document.querySelector(".codeview-footer .btn").click(); true`);
    await sleep(600);
    await b.eval(`document.querySelector(".codeview-host").scrollTop = 1e6; true`);
    await sleep(700);
    const afterShow = await names();
    check("a new test file is folded into one group at the end, and opens on click", !before.includes(true) && afterShow.includes(true), { before, afterShow });

    await b.eval(`document.querySelector(".fold-summary .fold-tests").click(); true`);
    await sleep(500);
    await b.eval(`document.querySelector(".codeview-host").scrollTop = 0; true`);
    await sleep(400);
    const chip = (await b.eval(`document.querySelector(".fold-summary .fold-tests")?.textContent ?? ""`)) as string;
    await b.eval(`document.querySelector(".fold-summary .fold-tests").click(); true`);
    await sleep(1200);
    const testAt = await b.eval(`(() => { const host = document.querySelector(".codeview-host"); const c = [...host.querySelectorAll("diffs-container")].find(c => c.shadowRoot.textContent.includes("CacheTest.kt")); return c ? { top: Math.round(c.getBoundingClientRect().top - host.getBoundingClientRect().top), scrollTop: Math.round(host.scrollTop), max: host.scrollHeight - host.clientHeight } : null; })()`);
    check("the header counts the folded tests and its show button scrolls to them", chip.includes("1 test file with only new code folded") && testAt !== null && testAt.scrollTop > 0 && (testAt.top < 80 || testAt.scrollTop >= testAt.max - 2), { chip, testAt });

    await b.eval(`location.hash = "#/compare/1..2"; true`);
    await waitFor(`document.querySelector(".compare .range-title")?.textContent.includes("(v1 → v2)") && [...document.querySelectorAll(".codeview-host diffs-container")].some(c => c.shadowRoot.textContent.includes("HUNDRED_V2"))`, 8000);
    await sleep(300);
    await b.eval(`document.activeElement?.blur(); true`);
    const cursorAt = (container: string) =>
      b.eval(`(() => { const c = [...document.querySelectorAll(".codeview-host diffs-container")].find(c => c.shadowRoot.textContent.includes(${JSON.stringify(container)})); const rows = c ? [...c.shadowRoot.querySelectorAll('[data-content] > [data-stet-mark~="cursor"]')] : []; return rows.map(r => r.getAttribute("data-line-type") + ":" + r.getAttribute("data-line")); })()`) as Promise<string[]>;
    await keys("z", "R", "g", "g");
    await sleep(500);
    const top = await cursorAt("Cache.kt");
    await keys("]", "c");
    await sleep(500);
    const change = await cursorAt("Cache.kt");
    check("gg puts a cursor on the first line, ]c jumps to the first change", top.length > 0 && change.some((x) => x.startsWith("change-")), { top, change });
    await keys("]", "b", "]", "c", "j");
    await sleep(600);
    const onAdd = await cursorAt("HUNDRED_V2");
    await keys("V", "2", "j");
    await sleep(400);
    const visualRows = await b.eval(`[...[...document.querySelectorAll(".codeview-host diffs-container")].find(c => c.shadowRoot.textContent.includes("HUNDRED_V2")).shadowRoot.querySelectorAll('code[data-additions] [data-content] > [data-stet-mark~="visual"]')].map(r => +r.getAttribute("data-line"))`);
    check("]b goes to the next file, V with a count selects lines", onAdd.includes("change-addition:10") && [10, 11, 12].every((n) => visualRows.includes(n)), { onAdd, visualRows });
    await keys("i");
    await sleep(700);
    const vimBox = await composer();
    await keys("v", "i", "m", "j", "j");
    await sleep(300);
    const afterJj = await b.eval(`({ value: document.querySelector(".codeview-host .new-thread textarea")?.value, focused: document.activeElement?.tagName })`);
    check("i opens the comment box on the selection; jj leaves it and keeps the text", (vimBox?.includes("lines 10–12") ?? false) && afterJj.value === "vim" && afterJj.focused !== "TEXTAREA", { vimBox, afterJj });
    await keys(KEY.Escape);
    await sleep(500);
    check("Esc then closes the box", (await b.eval(`!document.querySelector(".codeview-host .new-thread")`)) === true, null);
    await keys("z", "c");
    await sleep(600);
    const closedLines = await b.eval(`[...document.querySelectorAll(".codeview-host diffs-container")].find(c => c.shadowRoot.textContent.includes("Zbig.kt") && !c.shadowRoot.textContent.includes("Cache"))?.shadowRoot.querySelectorAll("[data-column-number]").length ?? -1`);
    await keys("z", "o");
    await sleep(600);
    const openLines = await cursorAt("HUNDRED_V2");
    check("zc closes the file under the cursor, zo opens it again", closedLines === 0 && openLines.length > 0, { closedLines, openLines });
    await keys(" ");
    await sleep(300);
    const which = await b.eval(`[...document.querySelectorAll(".which-key .which-item")].map(x => x.textContent)`);
    await b.screenshot(join(OUT, "shots", "ui-check-whichkey.png"));
    await keys("f", "f");
    await sleep(300);
    const pickerFocused = await b.eval(`document.activeElement?.closest(".picker") ? true : false`);
    await keys("c", "a", "c", "h", "e", "t");
    await sleep(200);
    const picked = await b.eval(`document.querySelector(".picker li.on .file-name")?.textContent ?? null`);
    await keys(KEY.Enter);
    await sleep(900);
    const afterPick = await cursorAt("CacheTest");
    check("Space shows what can follow; Space f f finds a file fuzzily and jumps there", which.some((x: string) => x.includes("find")) && pickerFocused && picked === "CacheTest.kt" && afterPick.length > 0, { which, pickerFocused, picked, afterPick });
    await keys("?");
    await sleep(300);
    const helpText = await b.eval(`document.querySelector(".help")?.textContent ?? ""`);
    await b.screenshot(join(OUT, "shots", "ui-check-help.png"));
    await keys(KEY.Escape);
    await sleep(200);
    check("? lists the keys by place, Esc closes it", helpText.includes("Changes (the diff)") && helpText.includes("next change") && (await b.eval(`!document.querySelector(".help")`)) === true, helpText.slice(0, 120));
    await b.screenshot(join(OUT, "shots", "ui-check-vim.png"));

    await keys("g", "g", " ", "s", "k");
    await sleep(300);
    await keys(..."next change".split(""));
    await sleep(300);
    const keyRows = await b.eval(`[...document.querySelectorAll(".picker li .key-desc")].map(x => x.textContent).slice(0, 3)`);
    await b.screenshot(join(OUT, "shots", "ui-check-keys.png"));
    await keys(KEY.Enter);
    await sleep(600);
    const ran = await cursorAt("Cache.kt");
    check("Space s k searches the keys and Enter runs the chosen one", keyRows[0] === "next change" && ran.some((x) => x.startsWith("change-")) && (await b.eval(`!document.querySelector(".picker")`)) === true, { keyRows, ran });
    await keys("?");
    await sleep(300);
    await keys(..."close the file".split(""));
    await sleep(200);
    const filtered = await b.eval(`[...document.querySelectorAll(".help td:last-child")].map(x => x.textContent)`);
    await keys(KEY.Escape);
    await sleep(200);
    check("the ? help filters as you type", filtered.length > 0 && filtered.length <= 3 && filtered.every((x: string) => x.includes("close the file")), filtered);

    const sideTab = (name: string) => b.eval(`[...document.querySelectorAll(".side-tabs button")].find(x => x.textContent.startsWith(${JSON.stringify(name)}))?.click(); true`);
    await b.eval(`location.hash = "#/compare/1..2"; true`);
    await waitFor(`[...document.querySelectorAll(".codeview-host diffs-container")].some(c => c.shadowRoot.textContent.includes("HUNDRED_V2"))`, 8000);
    await sideTab("Threads");
    await sleep(300);
    const hrefs = await b.eval(`({ tree: document.querySelector(".thread-row a")?.getAttribute("href") ?? null, ver: document.querySelector("header .versions a.ver")?.getAttribute("href") ?? null, mini: document.querySelector(".codeview-host .thread-mini")?.getAttribute("href") ?? null })`);
    await sideTab("Files");
    await sleep(300);
    const fileHref = await b.eval(`document.querySelector(".file-row a.file-link")?.getAttribute("href") ?? null`);
    check("threads, versions, thread cards and files are real links, so a middle click opens them in a new tab", !!hrefs.tree?.startsWith("#/thread/") && hrefs.ver === "#/compare/base..1" && !!hrefs.mini?.startsWith("#/thread/") && !!fileHref?.startsWith("#/compare/1..2?file="), { hrefs, fileHref });

    const mainContext = b.context;
    const tab = await b.send("browsingContext.create", { type: "tab" });
    b.context = tab.context;
    await b.navigate(`${url.split("#")[0]}#/thread/${t100}`);
    const opened = await waitFor(`document.querySelector(".detail-head .tid")?.textContent ?? null`, 10000);
    await b.send("browsingContext.close", { context: tab.context });
    b.context = mainContext;
    await b.send("browsingContext.activate", { context: mainContext }).catch(() => null);
    check("a link opened in a new tab works without the token in the URL", opened === `#${t100}`, opened);

    const sidebarCompare = await b.eval("location.hash");
    await b.eval(`location.hash = "#/thread/${t100}"; true`);
    await waitFor(`document.querySelector(".detail-head .tid")?.textContent === "#${t100}"`, 8000);
    await sideTab("Files");
    await b.eval(`document.querySelector('nav a[href*="/compare/"]').click(); true`);
    await waitFor(`location.hash.startsWith("#/compare/") && !!document.querySelector(".range-title")`, 8000);
    await sideTab("Threads");
    await waitFor(`!!document.querySelector(".thread-row a")`, 3000);
    const pickedThread = await b.eval(`document.querySelector(".thread-row a").getAttribute("href")`);
    await click(".thread-row a");
    await waitFor(`location.hash === ${JSON.stringify(pickedThread)} && !!document.querySelector(".thread-msgs")`, 8000);
    const pickedTab = await b.eval(`document.querySelector(".side-tabs .on")?.textContent`);
    await b.traverse(-1);
    await waitFor(`location.hash.startsWith("#/compare/") && !!document.querySelector(".range-title")`, 8000);
    const backTab = await b.eval(`document.querySelector(".side-tabs .on")?.textContent`);
    await b.traverse(1);
    await waitFor(`location.hash === ${JSON.stringify(pickedThread)} && !!document.querySelector(".thread-msgs")`, 8000);
    const forwardTab = await b.eval(`document.querySelector(".side-tabs .on")?.textContent`);
    check("picking a thread from Threads keeps its tree visible after a previous Files choice, including Back and Forward", pickedTab === "Threads" && backTab === "Threads" && forwardTab === "Threads", { pickedTab, backTab, forwardTab });
    await sideTab("Files");
    await b.traverse(-1);
    await waitFor(`location.hash.startsWith("#/compare/") && !!document.querySelector(".range-title")`, 8000);
    await b.traverse(1);
    await waitFor(`location.hash === ${JSON.stringify(pickedThread)} && !!document.querySelector(".thread-msgs")`, 8000);
    const explicitTab = await b.eval(`document.querySelector(".side-tabs .on")?.textContent`);
    check("an explicit Files choice on the thread still survives browser Back and Forward", explicitTab === "Files", { explicitTab });
    await b.traverse(-1);
    await waitFor(`location.hash.startsWith("#/compare/") && !!document.querySelector(".range-title")`, 8000);
    if (await b.eval("location.hash") !== sidebarCompare) {
      await b.eval(`location.hash = ${JSON.stringify(sidebarCompare)}; true`);
      await waitFor(`!!document.querySelector(".codeview-host diffs-container")`, 8000);
    }
    await sideTab("Files");

    const boxAt = await rect(".file-row input[type=checkbox]");
    const scrollBefore = await b.eval(`document.querySelector(".codeview-host").scrollTop`);
    if (boxAt) await pointer([{ type: "pointerMove", x: boxAt.x, y: boxAt.y }, { type: "pointerDown", button: 0 }, { type: "pointerUp", button: 0 }]);
    await sleep(400);
    await keys(" ");
    await sleep(400);
    const afterSpace = await b.eval(`({ which: !!document.querySelector(".which-key"), scroll: document.querySelector(".codeview-host").scrollTop, focus: document.activeElement?.tagName })`);
    await keys(KEY.Escape);
    await sleep(200);
    if (boxAt) await b.eval(`document.querySelector(".file-row input[type=checkbox]").click(); true`);
    check("after a click on a “viewed” checkbox the keys still work: Space opens the menu, the diff does not scroll", afterSpace.which === true && afterSpace.scroll === scrollBefore, { afterSpace, scrollBefore });

    await b.eval(`location.hash = "#/compare/base..2?file=src%2FZbig.kt&line=100"; true`);
    const deep = await waitFor(`(() => { const c = [...document.querySelectorAll(".codeview-host diffs-container")].find(c => c.shadowRoot.textContent.includes("HUNDRED_V2")); const rows = c ? [...c.shadowRoot.querySelectorAll('code[data-additions] [data-content] > [data-stet-mark~="cursor"]')].map(r => +r.getAttribute("data-line")) : []; return rows.includes(100) ? rows : null; })()`, 10000);
    const activeRow = await b.eval(`document.querySelector(".file-row.active .file-name")?.textContent ?? null`);
    check("a link with a file and a line opens the diff there with the cursor on it, and Files follows the cursor", !!deep && activeRow === "Zbig.kt", { deep, activeRow });

    const zbigItem = `[...document.querySelectorAll(".codeview-host diffs-container")].find(c => c.shadowRoot.textContent.includes("HUNDRED_V2"))`;
    const rowsMarked = (tag: string, side: string) => `[...(${zbigItem}?.shadowRoot.querySelectorAll('code[data-${side}] [data-content] > [data-stet-mark~="${tag}"]') ?? [])].map(r => +r.getAttribute("data-line"))`;
    const lineTop = (n: number) => `Math.round([...${zbigItem}.shadowRoot.querySelectorAll('code[data-additions] [data-content] > [data-line="${n}"]')][0].getBoundingClientRect().top - document.querySelector(".codeview-host").getBoundingClientRect().top)`;
    await b.eval(`location.hash = "#/compare/base..2?file=src%2FZbig.kt&line=8-12"; true`);
    await waitFor(`${rowsMarked("linked", "additions")}.join() === "8,9,10,11,12"`, 10000);
    await sleep(1600);
    const linkedRange = await b.eval(`({ linked: ${rowsMarked("linked", "additions")}, cursor: ${rowsMarked("cursor", "additions")}, first: ${lineTop(8)}, last: ${lineTop(12)}, height: document.querySelector(".codeview-host").clientHeight })`);
    await keys("j");
    await sleep(200);
    const inside = await b.eval(`${rowsMarked("linked", "additions")}.length`);
    await keys("5", "j");
    await sleep(300);
    const left = await b.eval(`${rowsMarked("linked", "additions")}.length`);
    await b.eval(`location.hash = "#/compare/base..2?file=src%2FZbig.kt&line=9-10&side=old"; true`);
    const oldSide = await waitFor(`(() => { const o = ${rowsMarked("linked", "deletions")}; return o.length ? { old: o, new: ${rowsMarked("linked", "additions")} } : null; })()`, 8000);
    check(
      "a link to a range of lines scrolls it into view from near the top and highlights it, the cursor on its first line; the highlight stays while the cursor is on those lines and goes when it leaves; side=old marks the old side",
      JSON.stringify(linkedRange.cursor) === "[8]" && linkedRange.first > 20 && linkedRange.first < 160 && linkedRange.last < linkedRange.height && inside === 5 && left === 0 && JSON.stringify(oldSide) === JSON.stringify({ old: [9, 10], new: [] }),
      { linkedRange, inside, left, oldSide },
    );

    const clipboard = () => b.eval(`navigator.clipboard.readText().catch(e => "error: " + e)`) as Promise<string>;
    const origin = url.split("#")[0];
    await b.eval(`location.hash = "#/compare/base..2?file=src%2FZbig.kt&line=98"; true`);
    await waitFor(`${rowsMarked("cursor", "additions")}.join() === "98"`, 8000);
    await sleep(500);
    await keys("V", "j", " ", "g", "Y");
    await sleep(400);
    const byKey = { copied: await clipboard(), toast: await b.eval(`document.querySelector(".toast")?.textContent ?? null`), visual: await b.eval(`${rowsMarked("visual", "additions")}.length`) };
    const g99 = await b.eval(`(() => { const r = [...${zbigItem}.shadowRoot.querySelectorAll("[data-column-number='99']")].pop().getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
    const g101 = await b.eval(`(() => { const r = [...${zbigItem}.shadowRoot.querySelectorAll("[data-column-number='101']")].pop().getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
    await pointer([{ type: "pointerMove", x: g99.x, y: g99.y }, { type: "pointerDown", button: 0 }, { type: "pointerMove", x: g101.x, y: g101.y, duration: 100 }, { type: "pointerUp", button: 0 }]);
    await waitFor(`document.querySelector(".codeview-host .new-thread .copy-link")`, 3000);
    await click(".codeview-host .new-thread .copy-link");
    await sleep(400);
    const byButton = await clipboard();
    await b.screenshot(join(OUT, "shots", "ui-check-copy-link.png"));
    await cancel();
    check(
      "Space g Y copies a link to the selected lines and leaves visual mode; Copy link on the comment box of selected lines copies theirs; the link has the review and no token",
      byKey.copied === `${origin}#/compare/base..2?file=src%2FZbig.kt&line=98-99&review=1` && (byKey.toast?.includes("copied a link to src/Zbig.kt:98–99") ?? false) && byKey.visual === 0 &&
        byButton === `${origin}#/compare/base..2?file=src%2FZbig.kt&line=99-101&review=1`,
      { byKey, byButton, origin },
    );

    await b.eval(`[...document.querySelectorAll(".presets .chip")].find(x => x.textContent === "what changed in v2")?.click(); true`);
    await sleep(800);
    const strip = await b.eval(`({ hash: location.hash, title: document.querySelector(".range-title")?.textContent ?? "", from: document.querySelector(".vstep.from .vlabel")?.textContent ?? null, to: document.querySelector(".vstep.to .vlabel")?.textContent ?? null })`);
    check("a preset picks the range, the strip marks both ends, the title says what is shown", strip.hash === "#/compare/1..2" && strip.from === "v1" && strip.to === "v2" && strip.title.startsWith("What changed in v2"), strip);
    const stepEl = (label: string) => `[...document.querySelectorAll(".vstep")].find(x => x.querySelector(".vlabel").textContent === ${JSON.stringify(label)})`;
    const stripClick = async (label: string, what: "from" | "to" | "body") => {
      await b.eval(`${stepEl(label)}.querySelector(${JSON.stringify(what === "body" ? ".vbody" : `.vend:nth-child(${what === "from" ? 1 : 2})`)}).click(); true`);
      await sleep(600);
      return (await b.eval("location.hash")) as string;
    };
    const ends = [await stripClick("base", "from"), await stripClick("v1", "to"), await stripClick("v2", "from"), await stripClick("v2", "body")];
    check(
      "the strip: from / to under a step set that end (crossing the other end moves it along), a click on a step shows what changed in it",
      JSON.stringify(ends) === JSON.stringify(["#/compare/base..2", "#/compare/base..1", "#/compare/2..now", "#/compare/1..2"]),
      ends,
    );
    await b.screenshot(join(OUT, "shots", "ui-check-strip.png"));

    await b.eval(`[...document.querySelectorAll(".compare-head .btn")].find(x => x.textContent.includes("Done up to"))?.click(); true`);
    const remembered = await waitFor(`document.querySelector(".reviewed-mark")?.textContent ?? null`, 5000);
    big({ 10: "val line10 = TEN_V3", 100: "val line100 = HUNDRED_V2" });
    const zbigPath = join(repo, "src/Zbig.kt");
    writeFileSync(zbigPath, readFileSync(zbigPath, "utf8").split("\n").filter((_, i) => i !== 117).join("\n"));
    run(repo, ["git", "add", "-A"]);
    run(repo, ["bun", CLI, "version", "create", "--label", "round three", "--json"]);
    await waitFor(`document.querySelectorAll("header .versions a.ver").length === 3`, 8000);
    const stale = await waitFor(`document.querySelector("header a.verdict.changed")?.textContent ?? null`, 5000);
    check("once a newer version is handed over, the header says the approval is of an older one", stale === "✓ approved at v2 · changed after", stale);
    await sleep(400);
    await keys(" ", "r", "v");
    await sleep(900);
    check("after “Done up to v2”, Space r v opens what changed since then: v2 → v3", (remembered?.includes("v2") ?? false) && (await b.eval("location.hash")) === "#/compare/2..3", { remembered, hash: await b.eval("location.hash") });
    await b.eval(`location.hash = "#/overview"; true`);
    const round = await waitFor(`document.querySelectorAll(".round li").length === 3 ? [...document.querySelectorAll(".round li")].map(x => x.className + ": " + x.textContent.slice(0, 60)) : null`, 5000);
    check("the Round page lists what is left: threads, new code since the last pass, drafts", Array.isArray(round) && round[1]!.startsWith("todo: Go through the new code"), round);

    run(repo, ["bun", CLI, "reply", String(t100), "--body", `Should I rename it too? Answer thread #${t10} first.`, "--intent", "question", "--json"]);
    run(repo, ["bun", CLI, "reply", String(tr), "--body", "Fixed.", "--intent", "fixed", "--json"]);
    await b.eval(`location.hash = "#/thread/${t100}"; true`);
    const strip2 = await waitFor(`document.querySelector(".state-strip.intent-question")?.textContent ?? null`, 8000);
    const codeOk = await waitFor(`(() => { const a = document.querySelector(".code-area"); const c = a?.querySelector("diffs-container"); const text = (a?.textContent ?? "") + (c?.shadowRoot?.textContent ?? ""); return text.includes("HUNDRED_V2") ? { mismatch: text.includes("mismatch") } : null; })()`, 8000);
    check("a thread's code renders when the file has other changes that shift its lines (v1 → v3 removes a line below)", codeOk?.mismatch === false, codeOk);
    const refHref = await b.eval(`document.querySelector(".thread-msgs .tref a")?.getAttribute("href") ?? null`);
    const roles = await b.eval(`[...document.querySelectorAll(".comment")].map(c => [c.className.includes("role-agent") ? "agent" : "reviewer", getComputedStyle(c).backgroundColor])`);
    check("a question from the agent says it waits for you, and #N in a reply links to that thread", (strip2?.includes("waits for your answer") ?? false) && refHref === `#/thread/${t10}`, { strip2, refHref });
    check("the agent's and the reviewer's messages have different backgrounds", roles.length >= 2 && new Set(roles.map((r: string[]) => r[1])).size >= 2, roles);
    await b.eval(`location.hash = "#/thread/${tr}"; true`);
    const unchanged = await waitFor(`[...document.querySelectorAll(".comment .badge")].map(x => x.textContent).find(x => x.includes("unchanged")) ?? null`, 8000);
    check("a “fixed” reply whose lines did not change is flagged", unchanged?.includes("lines unchanged since v2") ?? false, unchanged);

    await b.eval(`location.hash = "#/thread/${t100}"; true`);
    await waitFor(`document.querySelector(".detail-head .tid")?.textContent === "#${t100}"`, 8000);
    await sideTab("Threads");
    await b.eval(`document.activeElement?.blur(); true`);
    await keys("x");
    const resolvedLook = await waitFor(`document.querySelector(".state-strip.resolved") ? ({ strip: document.querySelector(".state-strip.resolved").textContent, event: document.querySelector(".conv-event.resolved")?.textContent ?? null, tree: !!document.querySelector(".thread-row.active.resolved .check") }) : null`, 5000);
    await b.screenshot(join(OUT, "shots", "ui-check-resolved.png"));
    check("a resolved thread shows it: a green strip, an entry in the conversation, a check in the tree (it stays there)", !!resolvedLook && resolvedLook.strip.includes("Resolved") && (resolvedLook.event?.includes("resolved") ?? false) && resolvedLook.tree, resolvedLook);
    await keys("X");
    await waitFor(`!document.querySelector(".state-strip.resolved")`, 5000);

    await keys("/");
    await sleep(300);
    await keys(..."line50 = 50".split(""));
    await waitFor(`document.querySelector(".search .snip.match")`, 6000);
    await keys(KEY.Enter);
    const peekHere = await waitFor(`document.querySelector(".thread-code .peek diffs-container") && document.querySelector(".thread-msgs textarea") ? document.querySelector(".thread-code .peek .peek-head").textContent : null`, 6000);
    await b.eval(`document.querySelector(".search .quote").click(); true`);
    const quoted = await waitFor(`document.querySelector(".thread-msgs > .composer textarea")?.value.includes("src/Zbig.kt:50") ? document.querySelector(".thread-msgs > .composer textarea").value : null`, 5000);
    await b.screenshot(join(OUT, "shots", "ui-check-thread-search.png"));
    check("on a thread, / searches all files at that step; a hit opens over the code, the conversation stays; ❝ quotes it into the reply", !!peekHere && !!quoted, { peekHere, quoted });
    await b.eval(`(() => { const ta = document.querySelector(".thread-msgs > .composer textarea"); ta.value = ""; ta.dispatchEvent(new Event("input", { bubbles: true })); ta.blur(); return true; })()`);
    const n50 = await b.eval(`(() => { const c = document.querySelector(".thread-code .peek diffs-container"); const el = [...c.shadowRoot.querySelectorAll("[data-column-number='50']")].pop(); const r = el?.getBoundingClientRect(); return r ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null; })()`);
    if (n50) await pointer([{ type: "pointerMove", x: n50.x, y: n50.y }, { type: "pointerDown", button: 0 }, { type: "pointerUp", button: 0 }]);
    await waitFor(`document.querySelector(".thread-code .peek .new-thread textarea")`, 5000);
    await b.eval(`document.querySelector(".thread-code .peek .new-thread textarea").focus(); true`);
    await keys(..."peek note".split(""));
    await chord([KEY.Control], "s");
    const peekCard = await waitFor(`[...document.querySelectorAll(".thread-code .peek .thread-mini")].map(x => x.textContent).find(x => x.includes("peek note")) ?? null`, 8000);
    const toastLink = await b.eval(`document.querySelector(".toast a")?.getAttribute("href") ?? null`);
    check("a thread written in the file preview shows up on its line there, and the toast links to it", !!peekCard && !!toastLink?.startsWith("#/thread/"), { n50, peekCard, toastLink });
    await keys(KEY.Escape);
    await sleep(300);

    const word = await b.eval(`(() => { const c = document.querySelector(".thread-code .code-area diffs-container"); const walker = document.createTreeWalker(c.shadowRoot, 4); for (let n = walker.nextNode(); n; n = walker.nextNode()) { const i = n.nodeValue.indexOf("HUNDRED_V2"); if (i >= 0) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 10); const b = r.getBoundingClientRect(); return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) }; } } return null; })()`);
    if (word) await pointer([{ type: "pointerMove", x: word.x, y: word.y }, { type: "pointerDown", button: 0 }, { type: "pointerUp", button: 0 }, { type: "pointerDown", button: 0 }, { type: "pointerUp", button: 0 }]);
    const usages = await waitFor(`document.getElementById("diff-search")?.value.includes("HUNDRED") ? document.getElementById("diff-search").value : null`, 5000);
    check("double-clicking a name in the thread's code finds where it is used", usages === "\\bHUNDRED_V2\\b", { word, usages });

    await b.eval(`(async () => { document.querySelector(".thread-code .code-area").style.width = "420px"; await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); return true; })()`);
    const columns = await b.eval(`(() => { const pre = document.querySelector(".thread-code .code-area diffs-container").shadowRoot.querySelector('[data-diff-type="split"][data-overflow="wrap"]'); return pre ? getComputedStyle(pre).gridTemplateColumns : null; })()`);
    const [, oldW, , newW] = String(columns).split(" ").map(parseFloat);
    check("split + wrap in a narrow pane: the old and the new column keep the same width", !!oldW && !!newW && Math.abs(oldW - newW) < 2, { columns });

    const piece = await b.eval(`(async () => { const area = document.querySelector(".thread-code .code-area"); const c = area.querySelector("diffs-container"); for (let w = 320; w >= 100; w -= 10) { area.style.width = w + "px"; await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); const walker = document.createTreeWalker(c.shadowRoot, 4); for (let n = walker.nextNode(); n; n = walker.nextNode()) { const i = n.nodeValue.indexOf("HUNDRED_V2"); if (i < 0 || !n.parentElement.closest("[data-additions]")) continue; const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 10); const rects = [...r.getClientRects()].filter(x => x.width > 0); if (rects.length > 1) { n.parentElement.scrollIntoView({ block: "center", behavior: "instant" }); const shown = [...r.getClientRects()].filter(x => x.width > 0); const last = shown[shown.length - 1]; return { w, x: Math.round(last.left + last.width / 2), y: Math.round(last.top + last.height / 2) }; } } } return null; })()`);
    await b.eval(`(() => { const i = document.getElementById("diff-search"); i.value = ""; i.dispatchEvent(new Event("input", { bubbles: true })); window.getSelection().removeAllRanges(); return true; })()`);
    if (piece) await pointer([{ type: "pointerMove", x: piece.x, y: piece.y }, { type: "pointerDown", button: 0 }, { type: "pointerUp", button: 0 }, { type: "pointerDown", button: 0 }, { type: "pointerUp", button: 0 }]);
    const wholeName = await waitFor(`document.getElementById("diff-search")?.value || null`, 5000);
    await b.eval(`document.querySelector(".thread-code .code-area").style.width = ""; true`);
    check("a double-click on a name that a wrapped line breaks in two searches for the whole name", wholeName === "\\bHUNDRED_V2\\b", { piece, wholeName });

    // the double-clicks put the keys on the code; a click on the header gives them back to the thread
    await b.eval(`document.querySelector(".detail-head h2").scrollIntoView({ block: "center", behavior: "instant" }); true`);
    await click(".detail-head h2");
    await b.eval(`document.activeElement?.blur(); true`);
    const startHash = await b.eval("location.hash");
    await keys("k");
    await sleep(700);
    const nextHash = await b.eval("location.hash");
    await chord([KEY.Control], "o");
    await sleep(700);
    const backHash = await b.eval("location.hash");
    await chord([KEY.Control], "i");
    await sleep(700);
    const fwdHash = await b.eval("location.hash");
    check("Ctrl+O jumps back to the thread you came from, Ctrl+I forward again", nextHash !== startHash && backHash === startHash && fwdHash === nextHash, { startHash, nextHash, backHash, fwdHash });

    await b.viewport(1920, 1000);
    await b.eval(`location.hash = "#/thread/${t100}"; true`);
    await waitFor(`document.querySelector(".detail-head .tid")?.textContent === "#${t100}"`, 8000);
    await sleep(800);
    const wide = await b.eval(`(() => { const c = document.querySelector(".thread-code").getBoundingClientRect(); const m = document.querySelector(".thread-msgs").getBoundingClientRect(); return { code: [Math.round(c.left), Math.round(c.right)], msgs: [Math.round(m.left), Math.round(m.right)], scroll: getComputedStyle(document.querySelector(".thread-msgs")).overflowY }; })()`);
    await b.screenshot(join(OUT, "shots", "ui-check-wide.png"));
    check("on a wide screen the thread is threads | code | messages, each column scrolling on its own", wide.msgs[0] >= wide.code[1] && wide.scroll === "auto", wide);
    const span = (sel: string) => `(() => { const r = document.querySelector(${JSON.stringify(sel)})?.getBoundingClientRect(); return r && r.height ? [Math.round(r.top), Math.round(r.bottom)] : null; })()`;
    const threadRows = () => b.eval(`({ head: ${span(".detail-head")}, strip: ${span(".state-strip")}, code: ${span(".thread-code")}, msgs: ${span(".thread-msgs")}, page: ${span(".detail")} })`) as Promise<{ head: number[]; strip: number[] | null; code: number[]; msgs: number[]; page: number[] }>;
    const rowsOk = (r: Awaited<ReturnType<typeof threadRows>>) =>
      r.code[0] === r.msgs[0] && r.code[0]! >= (r.strip ?? r.head)[1]! && r.code[1] === r.page[1] && r.msgs[1] === r.page[1];
    const withStrip = await threadRows();
    await b.eval(`document.querySelector(".state-strip").style.display = "none"; true`);
    await sleep(200);
    const noStrip = await threadRows();
    await b.screenshot(join(OUT, "shots", "ui-check-no-strip.png"));
    await b.eval(`document.activeElement?.blur(); true`);
    await keys(" ", "u", "l");
    await sleep(400);
    const noStripLeft = await threadRows();
    await keys(" ", "u", "l");
    await b.eval(`document.querySelector(".state-strip").style.display = ""; true`);
    await sleep(300);
    check(
      "the thread's code and conversation start at the same height under the header and reach the bottom, with the state strip and without it, in both column orders",
      !!withStrip.strip && rowsOk(withStrip) && !noStrip.strip && rowsOk(noStrip) && !noStripLeft.strip && rowsOk(noStripLeft) && noStripLeft.msgs[0] === noStrip.msgs[0],
      { withStrip, noStrip, noStripLeft },
    );
    const aside0 = await b.eval(`Math.round(document.querySelector("aside").getBoundingClientRect().width)`);
    const grip = await rect(".side-splitter");
    if (grip) await pointer([{ type: "pointerMove", x: grip.x, y: grip.y }, { type: "pointerDown", button: 0 }, { type: "pointerMove", x: grip.x + 120, y: grip.y, duration: 150 }, { type: "pointerUp", button: 0 }]);
    await sleep(300);
    const aside1 = await b.eval(`Math.round(document.querySelector("aside").getBoundingClientRect().width)`);
    await b.eval(`document.querySelector(".side-splitter").dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); true`);
    await sleep(300);
    const aside2 = await b.eval(`Math.round(document.querySelector("aside").getBoundingClientRect().width)`);
    check("the border next to the side panel can be dragged, a double-click resets it", Math.abs(aside1 - aside0 - 120) <= 4 && aside2 === aside0, { aside0, aside1, aside2 });

    const edges = (sel: string) => `(() => { const r = document.querySelector(${JSON.stringify(sel)})?.getBoundingClientRect(); return r ? [Math.round(r.left), Math.round(r.right)] : null; })()`;
    const threadCols = () => b.eval(`({ side: ${edges("aside")}, code: ${edges(".thread-code")}, msgs: ${edges(".thread-msgs")}, swapped: !!document.querySelector(".detail.msgs-left") })`) as Promise<{ side: [number, number]; code: [number, number]; msgs: [number, number]; swapped: boolean }>;
    const msgsW = async () => (await threadCols()).msgs.reduce((l, r) => r - l);
    const msgs0 = await msgsW();
    const msgsGrip = await rect(".msgs-splitter");
    if (msgsGrip) await pointer([{ type: "pointerMove", x: msgsGrip.x, y: msgsGrip.y }, { type: "pointerDown", button: 0 }, { type: "pointerMove", x: msgsGrip.x - 80, y: msgsGrip.y, duration: 150 }, { type: "pointerUp", button: 0 }]);
    await sleep(300);
    const msgs1 = await msgsW();
    await click(".msgs-splitter .splitter-swap");
    await sleep(400);
    const msgsLeft = await threadCols();
    await b.screenshot(join(OUT, "shots", "ui-check-msgs-left.png"));
    check(
      "the button on the messages border puts the conversation left of the code, next to the threads, and it keeps its width",
      msgsLeft.swapped && msgsLeft.side[1] <= msgsLeft.msgs[0] && msgsLeft.msgs[1] <= msgsLeft.code[0] && Math.abs(msgs1 - msgs0 - 80) <= 4 && Math.abs(msgsLeft.msgs[1] - msgsLeft.msgs[0] - msgs1) <= 2,
      { msgs0, msgs1, msgsLeft },
    );
    const leftGrip = await rect(".msgs-splitter");
    if (leftGrip) await pointer([{ type: "pointerMove", x: leftGrip.x, y: leftGrip.y + 40 }, { type: "pointerDown", button: 0 }, { type: "pointerMove", x: leftGrip.x + 50, y: leftGrip.y + 40, duration: 150 }, { type: "pointerUp", button: 0 }]);
    await sleep(300);
    const msgs2 = await msgsW();
    await b.eval(`document.activeElement?.blur(); true`);
    await keys("r");
    await sleep(400);
    const replyLeft = await b.eval(`document.activeElement?.tagName === "TEXTAREA" && !!document.activeElement.closest(".thread-msgs")`);
    await keys(KEY.Escape);
    await b.eval(`document.activeElement?.blur(); true`);
    const stepNow = `document.querySelector(".timeline .step.selected .step-label")?.textContent ?? null`;
    const step0 = await b.eval(stepNow);
    await keys("[");
    await sleep(300);
    const stepLeft = [step0, await b.eval(stepNow)];
    await b.navigate(url.replace("#", `#/thread/${t100}&`));
    await b.eval(`location.hash = "#/thread/${t100}"; true`);
    await waitFor(`document.querySelector(".detail-head .tid")?.textContent === "#${t100}" && document.querySelector(".thread-code .code-area")`, 8000);
    await sleep(800);
    const msgsReloaded = await threadCols();
    await b.eval(`document.activeElement?.blur(); true`);
    await keys(" ", "u", "L");
    await sleep(400);
    const msgsReset = await threadCols();
    const swapStore = await b.eval(`[localStorage.getItem("stet.swap.thread"), localStorage.getItem("stet.w.msgs")]`);
    check(
      "with the conversation on the left, dragging its border right widens it, r replies in it, the timeline keys work, a reload keeps it; Space u L puts it back on the right at its default width",
      Math.abs(msgs2 - msgs1 - 50) <= 4 && replyLeft === true && !!stepLeft[0] && !!stepLeft[1] && stepLeft[0] !== stepLeft[1] && msgsReloaded.swapped && msgsReloaded.msgs[1] <= msgsReloaded.code[0] && Math.abs(msgsReloaded.msgs[1] - msgsReloaded.msgs[0] - msgs2) <= 2 &&
        !msgsReset.swapped && msgsReset.msgs[0] >= msgsReset.code[1] && Math.abs(msgsReset.msgs[1] - msgsReset.msgs[0] - msgs0) <= 2 && JSON.stringify(swapStore) === "[null,null]",
      { msgs2, replyLeft, stepLeft, msgsReloaded, msgsReset, swapStore },
    );
    await keys(" ", "u", "l");
    await sleep(300);
    await keys("j");
    await waitFor(`location.hash !== "#/thread/${t100}" && document.querySelector(".thread-code .code-area")`, 8000);
    await sleep(500);
    const nextLeft = await threadCols();
    await keys(" ", "u", "l");
    await sleep(300);
    const backRight = await threadCols();
    check(
      "Space u l moves the conversation left and back; j opens the next thread with the conversation still on the left",
      nextLeft.swapped && nextLeft.msgs[1] <= nextLeft.code[0] && !backRight.swapped && backRight.msgs[0] >= backRight.code[1],
      { nextLeft, backRight },
    );

    await b.eval(`location.hash = "#/compare/1..2"; true`);
    await waitFor(`[...document.querySelectorAll(".codeview-host diffs-container")].some(c => c.shadowRoot.textContent.includes("HUNDRED_V2"))`, 8000);
    await sleep(500);
    const compareCols = () => b.eval(`({ side: ${edges("aside")}, pane: ${edges(".pane")}, swapped: !!document.querySelector("main.side-right") })`) as Promise<{ side: [number, number]; pane: [number, number]; swapped: boolean }>;
    const sideDefault = await compareCols();
    const sideGrip = await rect(".side-splitter");
    if (sideGrip) await pointer([{ type: "pointerMove", x: sideGrip.x, y: sideGrip.y }, { type: "pointerDown", button: 0 }, { type: "pointerMove", x: sideGrip.x + 60, y: sideGrip.y, duration: 150 }, { type: "pointerUp", button: 0 }]);
    await sleep(300);
    const sideBefore = await compareCols();
    await b.eval(`document.activeElement?.blur(); true`);
    await keys(" ", "u", "l");
    await sleep(400);
    const sideRight = await compareCols();
    await b.screenshot(join(OUT, "shots", "ui-check-side-right.png"));
    const cursorRows = `[...document.querySelectorAll(".codeview-host diffs-container")].flatMap(c => [...c.shadowRoot.querySelectorAll('[data-content] > [data-stet-mark~="cursor"]')].map(r => r.getAttribute("data-line-type") + ":" + r.getAttribute("data-line")))`;
    await keys("z", "R", "g", "g");
    await sleep(500);
    const cur0 = await b.eval(cursorRows);
    await keys("j");
    await sleep(300);
    const cur1 = await b.eval(cursorRows);
    await keys(" ", "e");
    await sleep(300);
    await b.eval(`[...document.querySelectorAll(".file-row")].find(r => r.querySelector(".file-name")?.textContent === "Zbig.kt")?.querySelector(".file-link").click(); true`);
    await sleep(800);
    const onZbig = await b.eval(`[...document.querySelectorAll(".codeview-host diffs-container")].find(c => c.shadowRoot.textContent.includes("HUNDRED_V2"))?.shadowRoot.querySelector('[data-content] > [data-stet-mark~="cursor"]') ? true : false`);
    const rightGrip = await rect(".side-splitter");
    if (rightGrip) await pointer([{ type: "pointerMove", x: rightGrip.x, y: rightGrip.y + 40 }, { type: "pointerDown", button: 0 }, { type: "pointerMove", x: rightGrip.x - 40, y: rightGrip.y + 40, duration: 150 }, { type: "pointerUp", button: 0 }]);
    await sleep(300);
    const sideWide = await compareCols();
    check(
      "Space u l puts the side panel right of the diff with its width; the cursor keys, the Files tab and a click on a file still work, and dragging its border left widens it",
      sideRight.swapped && sideRight.pane[1] <= sideRight.side[0] && sideRight.side[1] - sideRight.side[0] === sideBefore.side[1] - sideBefore.side[0] && cur0.length > 0 && cur1.length > 0 && JSON.stringify(cur0) !== JSON.stringify(cur1) && onZbig &&
        Math.abs(sideWide.side[1] - sideWide.side[0] - (sideRight.side[1] - sideRight.side[0]) - 40) <= 4,
      { sideBefore, sideRight, cur0, cur1, onZbig, sideWide },
    );
    await b.navigate(url.replace("#", "#/compare/1..2&"));
    await b.eval(`location.hash = "#/compare/1..2"; true`);
    await waitFor(`document.querySelector(".codeview-host diffs-container")`, 8000);
    await sleep(500);
    const sideKept = await compareCols();
    await b.viewport(700, 900);
    await sleep(400);
    const sidePhone = await compareCols();
    await b.viewport(1920, 1000);
    await sleep(300);
    await b.eval(`document.activeElement?.blur(); true`);
    await keys(" ", "u", "L");
    await sleep(400);
    const sideReset = await compareCols();
    check(
      "a reload keeps the side panel on the right; a narrow window stacks it above the diff as before; Space u L puts it back on the left at its default width",
      sideKept.swapped && sideKept.pane[1] <= sideKept.side[0] && sideKept.side[1] - sideKept.side[0] === sideWide.side[1] - sideWide.side[0] &&
        sidePhone.side[0] === sidePhone.pane[0] && !sideReset.swapped && sideReset.side[0] === 0 && sideReset.side[1] === sideDefault.side[1] - sideDefault.side[0],
      { sideKept, sidePhone, sideReset, sideDefault },
    );

    run(repo, ["git", "add", "-A"]);
    run(repo, ["git", "commit", "-q", "-m", "ui: first commit"]);
    writeFileSync(join(repo, "src/Extra.kt"), "val extra = 1\n");
    run(repo, ["git", "add", "-A"]);
    run(repo, ["git", "commit", "-q", "-m", "ui: second commit"]);
    await b.eval(`location.hash = "#/compare/base..now"; true`);
    await waitFor(`document.querySelector(".commits-chip")`, 8000);
    await b.eval(`document.activeElement?.blur(); true`);
    await keys(" ", "g", "c");
    const cpListed = await waitFor(`document.querySelectorAll(".commit-row").length >= 3 ? [...document.querySelectorAll(".commit-row .subject")].map(x => x.textContent) : null`, 8000);
    const commitRow = (s: string) => `[...document.querySelectorAll(".commit-row")].find(r => r.textContent.includes(${JSON.stringify(s)}))`;
    await b.eval(`${commitRow("ui: second commit")}.querySelector("a.commit-msg").click(); true`);
    const cpSingle = await waitFor(`document.querySelector(".range-title")?.textContent.startsWith("Commit ") && document.querySelector(".range-title").textContent.includes("1 file") ? document.querySelector(".range-title").textContent : null`, 8000);
    await b.eval(`${commitRow("ui: first commit")}.querySelector(".end").click(); true`);
    const cpBoth = await waitFor(`document.querySelector(".range-title")?.textContent.startsWith("2 commits") ? document.querySelector(".range-title").textContent : null`, 8000);
    const cpMarked = await b.eval(`document.querySelectorAll(".commit-row.in").length`);
    await b.eval(`${commitRow("base")}.querySelector("a.commit-msg").click(); true`);
    const cpRoot = await waitFor(`/^Commit \\w{8}: base · 3 files$/.test(document.querySelector(".range-title")?.textContent) ? location.hash : null`, 8000);
    const cpRootIn = await b.eval(`[...document.querySelectorAll(".commit-row.in")].map(r => r.querySelector(".subject").textContent)`);
    check("the repository's first commit shows alone, from the empty tree", (cpRoot?.startsWith("#/compare/empty..") ?? false) && JSON.stringify(cpRootIn) === JSON.stringify(["base"]), { cpRoot, cpRootIn });
    await keys(KEY.Escape);
    await sleep(300);
    const cpClosed = await b.eval(`!document.querySelector(".commit-picker")`);
    check("Space g c lists the branch's commits; a message shows one commit, first/last pick an inclusive range; Esc closes", (cpListed?.includes("ui: second commit") ?? false) && !!cpSingle && !!cpBoth && cpMarked === 2 && cpClosed, { cpListed, cpSingle, cpBoth, cpMarked, cpClosed });

    mkdirSync(join(repo, "app"));
    mkdirSync(join(repo, "docs"));
    writeFileSync(join(repo, "README.md"), "# demo\n");
    writeFileSync(join(repo, "app/build.gradle.kts"), "plugins {}\n");
    writeFileSync(join(repo, "docs/notes.md"), "notes\n");
    writeFileSync(join(repo, "src/Zzz.kt"), "val z = 1\n");
    test(["class CacheTest {", "    @Test fun put() = assertEquals(3, 1)", "}"]);
    run(repo, ["git", "add", "-A"]);
    run(repo, ["git", "commit", "-q", "-m", "ui: kinds"]);
    await b.eval(`location.hash = "#/compare/HEAD~1..HEAD"; true`);
    await sideTab("Files");
    const kinds = await waitFor(
      `(() => { const names = [...document.querySelectorAll(".file-row .file-name")].map(x => x.textContent); return names.includes("notes.md") ? { names, heads: [...document.querySelectorAll(".file-list h4")].map(x => x.textContent) } : null; })()`,
      8000,
    );
    const at = (n: string) => kinds?.names.indexOf(n) ?? -1;
    check(
      "files are ordered by kind: code, then resources, build and config, changed tests, docs, each group with a heading",
      at("Zzz.kt") < at("build.gradle.kts") && at("build.gradle.kts") < at("CacheTest.kt") && at("CacheTest.kt") < at("README.md") && at("README.md") < at("notes.md") &&
        JSON.stringify(kinds?.heads) === JSON.stringify(["Code (1)", "Resources, build and config (1)", "Changed tests (1)", "Docs (2)"]),
      kinds,
    );

    const said = (n: number, who: string) => Array.from({ length: n }, (_, i) => `${who} line ${i + 1} of a long message about the cache`).join("\n");
    const cli = (args: string[]) => JSON.parse(run(repo, ["bun", CLI, ...args, "--json"]));
    const talk = cli(["comment", "add", "--file", "src/Zzz.kt", "--range", "1-1", "--body", "why z?", "--as", "reviewer"]).id as number;
    const reply = (body: string, reviewer = false) => cli(["reply", String(talk), "--body", body, ...(reviewer ? ["--as", "reviewer"] : [])]).id as number;
    const longOld = reply(said(30, "old"));
    reply("ok, and the tests?", true);
    reply(said(6, "tests"));
    reply("fine", true);
    await b.viewport(1600, 800);
    await b.eval(`location.hash = "#/thread/${talk}"; true`);
    await waitFor(`document.querySelector(".detail-head .tid")?.textContent === "#${talk}"`, 8000);
    await sleep(1200);
    await b.eval(`location.hash = "#/compare/1..2"; true`);
    await sleep(500);
    const firstNewId = reply(said(4, "new"));
    reply(said(30, "newer"));
    await b.eval(`location.hash = "#/thread/${talk}"; true`);
    const convState = `(() => { const line = document.querySelector(".thread-msgs .new-line"); const col = document.querySelector(".thread-msgs"); if (!line) return null; const head = document.querySelector(".msgs-head"); return { head: head.textContent, scrollHeight: col.scrollHeight, clientHeight: col.clientHeight, lineTop: Math.round(line.getBoundingClientRect().top - col.getBoundingClientRect().top), scrollTop: col.scrollTop, next: line.nextElementSibling.querySelector(".msg").dataset.id, folded: [...document.querySelectorAll(".msg.folded")].map(x => x.dataset.id) }; })()`;
    await waitFor(`(${convState})?.lineTop < 80`, 8000);
    const convOpen = await b.eval(convState);
    check(
      "a long conversation opens at the first new message under a “new” line; the header counts messages and new ones; a long read message is folded",
      !!convOpen && convOpen.next === String(firstNewId) && convOpen.lineTop < 80 && convOpen.head.includes("7 messages") && convOpen.head.includes("2 new") && JSON.stringify(convOpen.folded) === JSON.stringify([String(longOld)]),
      convOpen,
    );
    await b.eval(`document.activeElement?.blur(); true`);
    const msgAt = () => b.eval(`document.querySelector(".msg.at-cursor")?.dataset.id ?? null`);
    await keys("G");
    await sleep(300);
    const atLast = await b.eval(`(() => { const col = document.querySelector(".thread-msgs"); return { id: document.querySelector(".msg.at-cursor")?.dataset.id ?? null, bottom: Math.round(col.scrollHeight - col.scrollTop - col.clientHeight) }; })()`);
    await keys("g", "g");
    await sleep(200);
    const atFirst = await msgAt();
    await keys("}");
    await sleep(200);
    const atSecond = await msgAt();
    await keys("z", "a");
    await sleep(200);
    const unfolded = await b.eval(`!document.querySelector('.msg[data-id="${longOld}"]').classList.contains("folded")`);
    await keys("r");
    await sleep(400);
    const replyingTo = await b.eval(`document.activeElement?.tagName === "TEXTAREA" ? document.activeElement.closest(".comment")?.querySelector(".msg")?.dataset.id ?? "?" : null`);
    await keys(KEY.Escape);
    await b.eval(`document.activeElement?.blur(); true`);
    check(
      "message keys: G the last message with the reply box, gg the first, } the next, za unfolds it, r replies to it",
      atLast.bottom <= 2 && atLast.id !== null && atFirst !== null && atSecond === String(longOld) && unfolded && replyingTo === String(longOld),
      { atLast, atFirst, atSecond, unfolded, replyingTo },
    );
    await b.screenshot(join(OUT, "shots", "ui-check-conversation.png"));

    const oldMessage = `.msg[data-id="${longOld}"]`;
    await b.eval(`document.querySelector(${JSON.stringify(oldMessage)}).scrollIntoView({ block: "start" }); true`);
    await click(`${oldMessage} .copy-comment-link`);
    const messageUrl = await clipboard();
    const expectedMessageUrl = `${origin}#/thread/${talk}?comment=${longOld}&review=1`;
    check("Copy link copies the exact message and review, without the access token", messageUrl === expectedMessageUrl, { messageUrl, expectedMessageUrl });
    const messageHome = b.context;
    const messageTab = await b.send("browsingContext.create", { type: "tab" });
    try {
      b.context = messageTab.context;
      await b.send("browsingContext.activate", { context: messageTab.context });
      await b.viewport(1600, 800);
      await b.navigate(messageUrl);
      await waitFor(`document.querySelector(${JSON.stringify(`${oldMessage}.linked:not(.folded)`)}).classList.contains("at-cursor")`, 10000);
      await sleep(1800);
      const messageLanding = await b.eval(`(() => { const m = document.querySelector(${JSON.stringify(oldMessage)}); const r = m.getBoundingClientRect(); const h = document.querySelector('.msgs-head').getBoundingClientRect(); return { linked: m.classList.contains('linked'), folded: m.classList.contains('folded'), top: Math.round(r.top), head: Math.round(h.bottom), count: document.querySelectorAll('.msg.linked').length }; })()`);
      check("a message permalink in a new tab unfolds the old reply, highlights it and stays there after the new-message scroll settles", messageLanding.linked && !messageLanding.folded && messageLanding.count === 1 && messageLanding.top >= messageLanding.head - 2 && messageLanding.top < messageLanding.head + 100, messageLanding);
      await b.screenshot(join(OUT, "shots", "ui-check-message-link.png"));
      await b.eval(`document.querySelector('.msg[data-id="${firstNewId}"] a.when').click(); true`);
      await waitFor(`document.querySelector('.msg[data-id="${firstNewId}"].linked.at-cursor')`, 5000);
      await b.traverse(-1);
      const messageBack = await waitFor(`document.querySelector(${JSON.stringify(`${oldMessage}.linked.at-cursor`)})?.dataset.id ?? null`, 5000);
      await b.traverse(1);
      const messageForward = await waitFor(`document.querySelector('.msg[data-id="${firstNewId}"].linked.at-cursor')?.dataset.id ?? null`, 5000);
      check("timestamps navigate between messages in the same thread; browser Back and Forward restore their targets", messageBack === String(longOld) && messageForward === String(firstNewId), { messageBack, messageForward });
      await b.viewport(780, 900);
      await b.navigate(messageUrl);
      await waitFor(`document.querySelector(${JSON.stringify(`${oldMessage}.linked.at-cursor:not(.folded)`)})`, 10000);
      await sleep(1800);
      const narrowMessage = await b.eval(`(() => { const r = document.querySelector(${JSON.stringify(oldMessage)}).getBoundingClientRect(); return { top: Math.round(r.top), height: innerHeight }; })()`);
      check("a message permalink scrolls into view on a narrow page too", narrowMessage.top >= 0 && narrowMessage.top < narrowMessage.height - 100, narrowMessage);
      await b.eval(`location.hash = "#/thread/${talk}?comment=9007199254740991&review=1"; true`);
      const missingMessage = await waitFor(`document.querySelector('.toast.error')?.textContent.includes('is not available in this thread') && !!document.querySelector('.thread-msgs') && !document.querySelector('.msg.linked')`, 5000);
      check("a missing message permalink explains the missing target and keeps the thread readable", missingMessage === true, { missingMessage });
    } finally {
      b.context = messageHome;
      await b.send("browsingContext.close", { context: messageTab.context });
      await b.send("browsingContext.activate", { context: messageHome });
    }

    await b.viewport(1400, 900);
    const injected = await b.eval(`({ pwned: String(window.__pwned ?? "none"), imgs: document.querySelectorAll("img").length + [...document.querySelectorAll("diffs-container")].reduce((n, c) => n + c.shadowRoot.querySelectorAll("img").length, 0), csp: window.__csp })`);
    check("HTML in file names and comments renders as text, and the page breaks no CSP rule", injected.pwned === "none" && injected.imgs === 0 && injected.csp.length === 0, injected);
    await b.screenshot(join(OUT, "shots", "ui-check-files.png"));

    const headerNow = `(document.querySelector("header.top .refresh")?.textContent.trim() ?? "") + " | " + (document.querySelector("header.top .now")?.textContent.trim() ?? "")`;
    await b.eval(`window.__headerNow = new Set(); new MutationObserver(() => window.__headerNow.add(${headerNow})).observe(document.querySelector("header.top"), { subtree: true, childList: true, characterData: true }); true`);
    for (let i = 0; i < 12; i++) {
      writeFileSync(join(repo, "src/Many.kt"), `val many = ${i}\n`);
      run(repo, ["git", "add", "-A"]);
      run(repo, ["bun", CLI, "version", "create", "--label", `step ${i}`, "--json"]);
    }
    const latest = JSON.parse(run(repo, ["bun", CLI, "status", "--json"])).versions as number;
    const headerSettled = await waitFor(`${headerNow} === "↻ | now = v${latest}" ? ${headerNow} : null`, 10000);
    const headerSeen = (await b.eval(`[...window.__headerNow]`)) as string[];
    check(
      "versions handed over in a row: the header never says “now changed” next to now = the latest version, and settles there",
      !!headerSettled && !headerSeen.some((h) => h.includes("changed") && h.endsWith(`now = v${latest}`)),
      { headerSettled, headerSeen },
    );
    await b.viewport(1280, 800);
    await b.eval(`location.hash = "#/compare/3..4"; true`);
    await waitFor(`document.querySelector("header.top button.older") && [...document.querySelectorAll("header.top a.ver")].some(a => a.textContent === "v${latest}")`, 10000);
    await sleep(800);
    const many = await b.eval(`(() => { const strip = document.querySelector(".vstrip").getBoundingClientRect(); const inStrip = (sel) => { const r = document.querySelector(sel)?.getBoundingClientRect(); return !!r && r.left >= strip.left - 1 && r.right <= strip.right + 1; }; return { pageW: document.documentElement.scrollWidth, winW: innerWidth, navRight: Math.round(document.querySelector("header.top nav").getBoundingClientRect().right), chips: document.querySelectorAll("header.top .versions a.ver").length, ends: [inStrip(".vstep.from"), inStrip(".vstep.to")], folds: document.querySelectorAll(".vstrip .vstep.fold").length, steps: [...document.querySelectorAll(".vstrip .vstep .vlabel")].map(e => e.textContent).join(" ") }; })()`);
    await b.screenshot(join(OUT, "shots", "ui-check-many-versions.png"));
    check(
      "with many versions the page stays as wide as the window: the last 6 in the header, the strip folds the versions far from the range and scrolls to it",
      many.pageW <= many.winW && many.navRight <= many.winW && many.chips === 6 && many.ends.every(Boolean) && many.folds >= 1,
      many,
    );
    await b.eval(`document.querySelector(".vstrip .vstep.fold .vbody").click(); true`);
    await sleep(300);
    const foldsAfterClick = await b.eval(`document.querySelectorAll(".vstrip .vstep.fold").length`);

    const pickVersion = async (query: string, mods: string[]) => {
      await b.eval(`document.activeElement?.blur(); true`);
      await keys(" ", "f", "v");
      await waitFor(`document.querySelector(".picker input")`, 3000);
      await b.eval(`(() => { const i = document.querySelector(".picker input"); i.value = ${JSON.stringify(query)}; i.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
      await sleep(200);
      await chord(mods, KEY.Enter);
      await sleep(400);
      return b.eval("location.hash") as Promise<string>;
    };
    const seven = latest - 4;
    const alone = await pickVersion("step 7", []);
    const asFrom = await pickVersion(`v${latest - 8}`, [KEY.Shift]);
    const asTo = await pickVersion(`v${latest}`, [KEY.Control]);
    check(
      "Space f v finds a version by its label: Enter shows what changed in it, Shift+Enter makes it “from”, Ctrl+Enter “to”; a click on a folded step shows its versions",
      alone === `#/compare/${seven - 1}..${seven}` && asFrom === `#/compare/${latest - 8}..${seven}` && asTo === `#/compare/${latest - 8}..${latest}` && foldsAfterClick < many.folds,
      { alone, asFrom, asTo, seven, latest, folds: many.folds, foldsAfterClick },
    );

    await b.eval(`location.hash = "#/thread/1"; true`);
    await waitFor(`document.querySelector(".timeline .step")`, 8000);
    await sleep(600);
    const timeline = await b.eval(`[...document.querySelectorAll(".timeline .step")].map(e => e.querySelector(".step-label").textContent + (e.classList.contains("fold") ? "*" : "")).join(" ")`);
    await b.eval(`location.hash = "#/overview"; true`);
    await waitFor(`document.querySelector(".round-versions")`, 8000);
    const roundsShown = await b.eval(`[...document.querySelectorAll(".round-versions")].map(d => (d.open ? "open " : "") + d.querySelector("summary").textContent.trim().slice(0, 40))`);
    check(
      "a thread's timeline folds the versions where nothing happened to it; the Round page groups versions by the review they answer",
      /\*/.test(timeline) && roundsShown.length >= 1 && roundsShown[0].startsWith("open"),
      { timeline, roundsShown },
    );

    // viewed is on a change: a revert to content ticked before, or deleting it, is a change not seen yet
    const manyRow = `[...document.querySelectorAll(".file-row")].find(r => r.querySelector(".file-name").textContent === "Many.kt")`;
    const filesOf = async (range: string, names: number) => {
      await b.eval(`location.hash = "#/compare/${range}"; true`);
      await sideTab("Files");
      return waitFor(`document.querySelectorAll(".file-row").length === ${names} && ${manyRow} ? { head: document.querySelector(".file-list .side-head").textContent, many: ${manyRow}.querySelector("input").checked } : null`, 8000);
    };
    await filesOf(`${latest - 1}..${latest}`, 1);
    await b.eval(`${manyRow}.querySelector("input").click(); document.activeElement?.blur(); true`);
    await sleep(400);
    const version = (label: string) => {
      run(repo, ["git", "add", "-A"]);
      run(repo, ["bun", CLI, "version", "create", "--label", label, "--json"]);
    };
    writeFileSync(join(repo, "src/Many.kt"), "val many = 99\n");
    writeFileSync(join(repo, "src/test/ManyTest.kt"), "class ManyTest\n");
    version("many and its test");
    writeFileSync(join(repo, "src/Many.kt"), "val many = 11\n");
    version("many back");
    rmSync(join(repo, "src/Many.kt"));
    version("many gone");
    await waitFor(`[...document.querySelectorAll("header.top a.ver")].some(a => a.textContent === "v${latest + 3}")`, 10000);
    const reverted = await filesOf(`${latest + 1}..${latest + 2}`, 1);
    const deleted = await filesOf(`${latest + 2}..${latest + 3}`, 1);
    check("a file put back to content ticked viewed, or deleted after, is not viewed: the change is new; one file is “1 file”", reverted?.many === false && deleted?.many === false && deleted?.head === "1 file · 0/1 viewed", { reverted, deleted });

    await b.eval(`location.hash = "#/compare/${latest}..${latest + 1}"; true`);
    await waitFor(`document.querySelector(".fold-summary .fold-tests")`, 8000);
    await b.eval(`(() => { const t = document.querySelector(".fold-summary .fold-tests"); if (t.textContent.includes("hide")) t.click(); return true; })()`);
    const hidden = await filesOf(`${latest}..${latest + 1}`, 2);
    await b.eval(`${manyRow}.querySelector("input").click(); document.activeElement?.blur(); true`);
    const pass = await waitFor(`document.querySelector(".reviewed-mark")?.textContent ?? null`, 5000);
    const counted = await b.eval(`document.querySelector(".file-list .side-head").textContent`);
    check(
      "a test file with only new code is hidden and not counted: ticking the one file shown remembers the pass",
      hidden?.head === "2 files · 0/1 viewed · 1 hidden" && counted === "2 files · 1/1 viewed · 1 hidden" && pass === `✓ you went through v${latest + 1}`,
      { hidden, counted, pass },
    );

    writeFileSync(join(repo, "src/Zzz.kt"), "val z = 2\n");
    version("z");
    const bannered = await waitFor(`document.querySelector(".banner")?.textContent.includes("v${latest + 4}") ?? null`, 10000);
    await sleep(400);
    await keys(" ", "r", "v");
    const sinceShown = await waitFor(`location.hash === "#/compare/${latest + 1}..${latest + 4}" && !document.querySelector(".banner")`, 5000);
    check("the banner about a new version goes when Space r v opens what changed since the last pass", !!bannered && !!sinceShown, { bannered, hash: await b.eval("location.hash") });

    mkdirSync(join(repo, "res"), { recursive: true });
    writeFileSync(join(repo, "res/card.png"), pngCard(240, 160, { bar: { y: 0, h: 30, color: [40, 90, 200, 255] } }));
    writeFileSync(join(repo, "res/logo.svg"), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="12" fill="#2f6fdd"/></svg>\n`);
    mkdirSync(join(repo, "app"), { recursive: true });
    writeFileSync(join(repo, "app/Long.kt"), Array.from({ length: 300 }, (_, i) => `val long${i} = ${i}`).join("\n") + "\n");
    run(repo, ["git", "add", "-A"]);
    run(repo, ["bun", CLI, "version", "create", "--label", "card", "--json"]);
    writeFileSync(join(repo, "res/card.png"), pngCard(240, 160, { bar: { y: 0, h: 30, color: [200, 60, 60, 255] }, box: { x: 20, y: 60, w: 40, h: 40, color: [0, 160, 80, 255] } }));
    writeFileSync(join(repo, "res/icon.png"), pngCard(24, 24, { box: { x: 4, y: 4, w: 8, h: 8, color: [200, 0, 0, 255] } }));
    writeFileSync(join(repo, "res/logo.svg"), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="10" fill="#c53030"/></svg>\n`);
    run(repo, ["git", "add", "-A"]);
    run(repo, ["bun", CLI, "version", "create", "--label", "red card", "--json"]);
    const imgV = JSON.parse(run(repo, ["bun", CLI, "status", "--json"])).versions as number;
    await b.viewport(1400, 900);
    await b.eval(`location.hash = "#/compare/${imgV - 1}..${imgV}"; true`);
    await waitFor(`[...document.querySelectorAll(".img-diff img")].length >= 5 && [...document.querySelectorAll(".img-diff img")].every(i => i.complete && i.naturalWidth > 0)`, 10000);
    await sleep(500);
    const imgShown = await b.eval(`({ files: [...document.querySelectorAll(".img-diff")].map(d => d.dataset.file), caption: document.querySelector('.img-diff[data-file="res/card.png"] .img-diff-caption')?.textContent, icon: (() => { const i = document.querySelector('.img-diff[data-file="res/icon.png"] img'); return i ? [i.naturalWidth, Math.round(i.getBoundingClientRect().width)] : null; })(), emptyRow: [...document.querySelectorAll(".codeview-host diffs-container[data-stet-viewer]")].length })`);
    check(
      "an image in the diff shows as pictures with its size and bytes; an icon is enlarged; old and new side by side",
      imgShown.files.join(",") === "res/card.png,res/icon.png,res/logo.svg" && (imgShown.caption?.startsWith("PNG · 240×160 ·") ?? false) && imgShown.icon?.[0] === 24 && imgShown.icon[1] >= 96 && imgShown.emptyRow === 3,
      imgShown,
    );
    const modeOf = async (name: string, ready: string) => {
      await b.eval(`[...document.querySelectorAll('.img-diff[data-file="res/card.png"] .seg button')].find(x => x.textContent === ${JSON.stringify(name)}).click(); true`);
      return waitFor(ready, 5000);
    };
    const swipe = await modeOf("swipe", `document.querySelector(".img-stack.mode-swipe .img-stack-divider")`);
    const onion = await modeOf("onion skin", `document.querySelector(".img-stack.mode-onion")`);
    const diffText = await modeOf("difference", `(() => { const t = document.querySelector(".img-diff-canvas .img-stack-labels")?.textContent ?? ""; return /px differ/.test(t) ? t : null; })()`);
    await modeOf("side by side", `document.querySelectorAll('.img-diff[data-file="res/card.png"] .img-pane').length === 2`);
    check("an image that changed can be compared side by side, by swipe, onion skin and pixel difference", !!swipe && !!onion && /all within/.test(diffText ?? ""), { swipe: !!swipe, onion: !!onion, diffText });

    const svgToggle = (want: string) => b.eval(`(() => { const t = [...document.querySelectorAll(".img-svg-toggle")][0]; if (!t) return null; const before = t.textContent; t.click(); return before; })()`).then(async (before) => ({ before, ok: await waitFor(want, 5000) }));
    const toCode = await svgToggle(`!document.querySelector('.img-diff[data-file="res/logo.svg"]') && [...document.querySelectorAll(".codeview-host diffs-container")].some(h => h.shadowRoot?.querySelector("[data-title]")?.textContent === "res/logo.svg" && h.shadowRoot.querySelector("[data-line]")?.textContent.includes("circle"))`);
    const toPicture = await svgToggle(`document.querySelector('.img-diff[data-file="res/logo.svg"] img')?.getBoundingClientRect().width >= 96`);
    check("an SVG (only a viewBox, no size) shows as a picture, enlarged, and the button on its header switches it to its code and back", toCode.before?.includes("code") && !!toCode.ok && toPicture.before?.includes("picture") && !!toPicture.ok, { toCode, toPicture });
    await b.eval(`document.activeElement?.blur(); true`);
    await keys("g", "g");
    await sleep(200);
    await keys("j", "j", "j");
    await sleep(300);
    const svgStop = await b.eval(`document.querySelector(".file-toggle.at-cursor")?.closest("diffs-container")?.shadowRoot?.querySelector("[data-title]")?.textContent ?? "none"`);
    check("an SVG shown as a picture is one stop for the cursor, like an image: j does not walk its hidden code", svgStop === "res/logo.svg", svgStop);
    await keys("g", "g");
    await sleep(500);

    const pane = await b.eval(`(() => { const r = document.querySelectorAll('.img-diff[data-file="res/card.png"] .img-box')[1].getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; })()`);
    await pointer([{ type: "pointerMove", x: pane.x + 10, y: pane.y + 5 }, { type: "pointerDown", button: 0 }, { type: "pointerMove", x: pane.x + Math.round(pane.w / 2), y: pane.y + 40 }, { type: "pointerMove", x: pane.x + Math.round(pane.w / 2) + 5, y: pane.y + 45 }, { type: "pointerUp", button: 0 }]);
    await waitFor(`document.querySelector(".img-diff .new-thread textarea")`, 3000);
    await b.eval(`(() => { const t = document.querySelector(".img-diff .new-thread textarea"); t.focus(); return true; })()`);
    await keys(..."why red?");
    await b.eval(`[...document.querySelectorAll(".img-diff .new-thread button")].find(x => x.textContent.includes("Save draft")).click(); true`);
    const framed = await waitFor(`document.querySelector('.img-diff[data-file="res/card.png"] a.img-frame[data-thread]')?.dataset.thread`, 8000);
    const imgThread = framed ? JSON.parse(run(repo, ["bun", CLI, "thread", "show", String(framed), "--as", "reviewer", "--json"])) : null;
    check(
      "a drag on an image starts a thread on that area; it is drawn as a frame, and the agent gets the image with the area framed and a crop",
      !!imgThread && imgThread.thread.region.iw === 240 && imgThread.thread.region.w > 50 && imgThread.thread.region.h > 10 && existsSync(imgThread.image?.shot ?? "") && existsSync(imgThread.image?.crop ?? ""),
      { framed, region: imgThread?.thread.region, image: imgThread?.image },
    );

    await b.eval(`location.hash = "#/thread/${framed}"; true`);
    await waitFor(`document.querySelector(".img-area .img-crop img")?.complete && document.querySelector(".timeline .img-step-thumb")`, 8000);
    await b.eval(`[...document.querySelectorAll(".side-tabs button")].find(x => x.textContent.startsWith("Threads")).click(); true`);
    await waitFor(`document.querySelector('.thread-row a[href="#/thread/${framed}"]')`, 3000);
    const page = await b.eval(`({ head: document.querySelector(".detail-head h2")?.textContent, crop: !!document.querySelector(".img-area .img-crop .img-frame"), tree: document.querySelector('.thread-row a[href="#/thread/${framed}"] .line')?.textContent, csp: window.__csp.length })`);
    await b.screenshot(join(OUT, "shots", "ui-check-image-thread.png"));
    check(
      "a thread on an image shows the area on its page and in each timeline step; lists say “area W×H” instead of lines",
      (page.head?.includes("area") ?? false) && page.crop && (page.tree?.startsWith("area ") ?? false) && page.csp === 0,
      page,
    );

    const zoomOf = (sel: string) => b.eval(`[...document.querySelectorAll(${JSON.stringify(sel)})].map(v => ({ zoomed: v.classList.contains("zoomed"), w: Math.round(v.firstElementChild.getBoundingClientRect().width), x: Math.round(v.scrollLeft), y: Math.round(v.scrollTop) }))`) as Promise<{ zoomed: boolean; w: number; x: number; y: number }[]>;
    const centre = (sel: string) => b.eval(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: Math.round(r.left + Math.min(r.width, 200) / 2), y: Math.round(r.top + Math.min(r.height, 200) / 2) }; })()`) as Promise<{ x: number; y: number }>;
    const areaOf = async () => ({ views: await zoomOf(".img-area .img-view"), img: await b.eval(`Math.round(document.querySelector(".img-area .img-crop img").getBoundingClientRect().width)`), level: await b.eval(`document.querySelector(".code-label .img-zoom-level")?.textContent ?? null`) });
    await b.eval(`document.activeElement?.blur(); true`);
    await pointer([{ type: "pointerMove", ...(await centre(".img-area .img-view")) }]);
    const areaFit = await areaOf();
    await keys("+");
    await sleep(200);
    const areaIn = await areaOf();
    await b.eval(`[...document.querySelectorAll(".code-label .img-zoom-bar button")].find(x => x.textContent === "100%").click(); true`);
    await sleep(200);
    const areaFull = await areaOf();
    await keys("0");
    await sleep(200);
    const areaBack = await areaOf();
    check(
      "on an image thread's page the area zooms inside its crop: + over it zooms in, 100% shows the image's own pixels, 0 fits the crop again",
      areaFit.views[0]?.zoomed === false &&
        areaFit.views[0].w > 0 &&
        areaIn.views[0]?.zoomed === true &&
        areaIn.views[0].w > areaFit.views[0].w &&
        areaIn.img === Math.round((240 * parseInt(areaIn.level ?? "0")) / 100) &&
        areaFull.views[0]?.zoomed === true &&
        areaFull.img === 240 &&
        JSON.stringify(areaBack) === JSON.stringify(areaFit),
      { areaFit, areaIn, areaFull, areaBack },
    );

    await b.eval(`[...document.querySelectorAll(".code-label .seg button")].find(x => x.textContent === "whole image").click(); true`);
    await waitFor(`document.querySelector(".img-area .img-view img")?.complete && document.querySelector(".code-label .img-zoom-bar")`, 5000);
    await b.eval(`document.activeElement?.blur(); true`);
    await pointer([{ type: "pointerMove", ...(await centre(".img-area .img-view")) }]);
    const wholeFit = await zoomOf(".img-area .img-view");
    await keys("+");
    await sleep(200);
    const wholeIn = { views: await zoomOf(".img-area .img-view"), level: await b.eval(`document.querySelector(".code-label .img-zoom-level")?.textContent`) };
    await keys("0");
    await sleep(200);
    const wholeBack = await zoomOf(".img-area .img-view");
    check(
      "on an image thread's page the whole image zooms: + over it zooms in, 0 fits it again",
      wholeFit[0]?.zoomed === false && wholeIn.views[0]?.zoomed === true && wholeIn.level === "150%" && wholeIn.views[0].w === Math.round(wholeFit[0].w * 1.5) && JSON.stringify(wholeBack) === JSON.stringify(wholeFit),
      { wholeFit, wholeIn, wholeBack },
    );

    await b.eval(`location.hash = "#/compare/${imgV - 1}..${imgV}"; true`);
    const pair = `.img-diff[data-file="res/card.png"] .img-view`;
    await waitFor(`document.querySelectorAll('${pair} img').length === 2 && [...document.querySelectorAll('${pair} img')].every(i => i.complete)`, 10000);
    await b.eval(`document.activeElement?.blur(); true`);
    await keys("g", "g");
    await sleep(400);
    const pairFit = await zoomOf(pair);
    const newView = `.img-diff[data-file="res/card.png"] .img-pane:nth-child(2) .img-view`;
    await pointer([{ type: "pointerMove", ...(await centre(newView)) }]);
    await keys("+", "+", "+", "+");
    await sleep(300);
    const overNew = await centre(newView);
    await b.send("input.performActions", { context: b.context, actions: [{ type: "wheel", id: "wheel", actions: [{ type: "scroll", x: overNew.x, y: overNew.y, deltaX: 150, deltaY: 120 }] }] });
    await sleep(600);
    const pairIn = { views: await zoomOf(pair), level: await b.eval(`document.querySelector('.img-diff[data-file="res/card.png"] .img-zoom-level')?.textContent`) };
    await b.screenshot(join(OUT, "shots", "ui-check-image-zoom-pair.png"));
    check(
      "the two versions side by side zoom and scroll together: + four times is 400% on both, a wheel over one scrolls both",
      pairIn.level === "400%" && pairIn.views.length === 2 && pairIn.views.every((v) => v.zoomed && v.w === 960 && v.x > 0 && v.y > 0 && v.x === pairIn.views[0]!.x && v.y === pairIn.views[0]!.y),
      { pairFit, pairIn },
    );

    const zv = await b.eval(`(() => { const v = document.querySelector('${newView}'); const r = v.getBoundingClientRect(); return { left: r.left, top: r.top, sl: v.scrollLeft, st: v.scrollTop }; })()`);
    const d1 = { x: Math.round(zv.left + 60), y: Math.round(zv.top + 40) };
    const d2 = { x: Math.round(zv.left + 180), y: Math.round(zv.top + 120) };
    const want = { x: Math.floor((d1.x - zv.left + zv.sl) / 4), y: Math.floor((d1.y - zv.top + zv.st) / 4), x1: Math.ceil((d2.x - zv.left + zv.sl) / 4), y1: Math.ceil((d2.y - zv.top + zv.st) / 4) };
    await pointer([{ type: "pointerMove", ...d1 }, { type: "pointerDown", button: 0 }, { type: "pointerMove", x: d2.x - 20, y: d2.y - 10 }, { type: "pointerMove", ...d2 }]);
    await sleep(200);
    await b.screenshot(join(OUT, "shots", "ui-check-image-zoom-draw.png"));
    await pointer([{ type: "pointerUp", button: 0 }]);
    await waitFor(`document.querySelector(".img-diff .new-thread textarea")`, 3000);
    await b.eval(`(() => { const t = document.querySelector(".img-diff .new-thread textarea"); t.focus(); return true; })()`);
    await keys(..."this corner");
    await b.eval(`[...document.querySelectorAll(".img-diff .new-thread button")].find(x => x.textContent.includes("Save draft")).click(); true`);
    const zoomedId = await waitFor(`[...document.querySelectorAll('.img-diff[data-file="res/card.png"] a.img-frame[data-thread]')].map(a => a.dataset.thread).find(id => id !== "${framed}")`, 8000);
    const zoomedRegion = zoomedId ? JSON.parse(run(repo, ["bun", CLI, "thread", "show", String(zoomedId), "--as", "reviewer", "--json"])).thread.region : null;
    const frameOnScreen = await b.eval(`(() => { const v = document.querySelector('${newView}'); const r = v.querySelector('a.img-frame[data-thread="${zoomedId}"]')?.getBoundingClientRect(); const o = v.getBoundingClientRect(); return r ? { x: (r.left - o.left + v.scrollLeft) / 4, y: (r.top - o.top + v.scrollTop) / 4 } : null; })()`);
    const near = (a: number, b: number) => Math.abs(a - b) <= 1;
    check(
      "a frame drawn on a zoomed, scrolled image is saved in the image's pixels and drawn where it was dragged",
      !!zoomedRegion && zoomedRegion.iw === 240 && near(zoomedRegion.x, want.x) && near(zoomedRegion.y, want.y) && near(zoomedRegion.w, want.x1 - want.x) && near(zoomedRegion.h, want.y1 - want.y) && !!frameOnScreen && near(frameOnScreen.x, zoomedRegion.x) && near(frameOnScreen.y, zoomedRegion.y),
      { want, zoomedRegion, frameOnScreen },
    );

    const wheelFrom = await b.eval(`(() => { const v = document.querySelector('${newView}'); const r = v.getBoundingClientRect(); return { left: r.left, top: r.top, sl: v.scrollLeft, st: v.scrollTop, w: v.firstElementChild.getBoundingClientRect().width }; })()`);
    const under = { x: Math.round(wheelFrom.left + 100), y: Math.round(wheelFrom.top + 80) };
    // a WebDriver wheel action carries no Ctrl in Firefox: the event is dispatched from the page
    await b.eval(`document.querySelector('${newView}').dispatchEvent(new WheelEvent("wheel", { ctrlKey: true, deltaY: -100, clientX: ${under.x}, clientY: ${under.y}, bubbles: true, cancelable: true })); true`);
    await sleep(400);
    const wheelTo = await b.eval(`(() => { const v = document.querySelector('${newView}'); const r = v.getBoundingClientRect(); return { left: r.left, top: r.top, sl: v.scrollLeft, st: v.scrollTop, w: v.firstElementChild.getBoundingClientRect().width }; })()`);
    const k0 = wheelFrom.w / 240;
    const k = wheelTo.w / 240;
    const pointBefore = { x: (under.x - wheelFrom.left + wheelFrom.sl) / k0, y: (under.y - wheelFrom.top + wheelFrom.st) / k0 };
    const pointAfter = { x: (under.x - wheelTo.left + wheelTo.sl) / k, y: (under.y - wheelTo.top + wheelTo.st) / k };
    check(
      "Ctrl+wheel zooms in around the mouse: the pixel under it stays under it",
      k0 === 4 && k > 4.5 && Math.abs(pointBefore.x - pointAfter.x) < 1 && Math.abs(pointBefore.y - pointAfter.y) < 1,
      { k0, k, pointBefore, pointAfter },
    );

    await keys("0");
    await sleep(300);
    const pairBack = await zoomOf(pair);
    await b.eval(`[...document.querySelectorAll('.img-diff[data-file="res/card.png"] .img-zoom-bar button')].find(x => x.textContent === "100%").click(); true`);
    await sleep(200);
    const pairFull = await zoomOf(pair);
    await b.eval(`(() => { const v = document.querySelector('${newView}'); v.scrollTop = 0; v.scrollLeft = 0; return true; })()`);
    await sleep(200);
    const tagShown = await b.eval(`(() => {
      const v = document.querySelector('${newView}');
      const f = v.querySelector('a.img-frame[data-thread="${framed}"]');
      const t = f?.querySelector(".img-frame-tag").getBoundingClientRect();
      const o = v.getBoundingClientRect();
      return t ? { frameTop: Math.round(f.getBoundingClientRect().top - o.top), room: [t.left - o.left, t.top - o.top, o.right - t.right, o.bottom - t.bottom].map(Math.round) } : null;
    })()`);
    check(
      "the tag of a frame at the very top of a zoomed image stays inside the image's view, not cut off",
      !!tagShown && tagShown.frameTop < 20 && tagShown.room.every((d: number) => d >= 0),
      tagShown,
    );
    const cornerId = JSON.parse(run(repo, ["bun", CLI, "comment", "add", "--file", "res/card.png", "--region", "236,156,4,4", "--at", String(imgV), "--body", "the last pixels", "--draft", "--as", "reviewer", "--json"])).id as number;
    await waitFor(`document.querySelector('${newView} a.img-frame[data-thread="${cornerId}"]')`, 8000);
    await b.eval(`(() => { const v = document.querySelector('${newView}'); v.scrollTop = v.scrollHeight; v.scrollLeft = v.scrollWidth; return true; })()`);
    await sleep(200);
    const cornerTag = await b.eval(`(() => {
      const v = document.querySelector('${newView}');
      const t = v.querySelector('a.img-frame[data-thread="${cornerId}"] .img-frame-tag')?.getBoundingClientRect();
      const i = v.querySelector("img").getBoundingClientRect();
      const o = v.getBoundingClientRect();
      return t ? { past: [v.scrollWidth - Math.round(i.width), v.scrollHeight - Math.round(i.height)], onImage: [t.left - i.left, t.top - i.top, i.right - t.right, i.bottom - t.bottom].map(Math.round), inView: [t.left - o.left, t.top - o.top, o.right - t.right, o.bottom - t.bottom].map(Math.round) } : null;
    })()`);
    check(
      "the tag of a small frame in the bottom right corner of a zoomed image stays on the image, inside its view: the view does not scroll past the image for it",
      !!cornerTag && cornerTag.past.every((d: number) => d <= 0) && [...cornerTag.onImage, ...cornerTag.inView].every((d: number) => d >= 0),
      cornerTag,
    );
    await b.eval(`[...document.querySelectorAll('.img-diff[data-file="res/card.png"] .img-zoom-bar button')].find(x => x.textContent === "fit").click(); true`);
    await sleep(200);
    const pairFitAgain = await zoomOf(pair);
    check(
      "0 and the fit button put both versions back as they were, scroll and all; 100% shows the image's own pixels",
      JSON.stringify(pairBack) === JSON.stringify(pairFit) && pairFull.every((v) => v.zoomed && v.w === 240) && JSON.stringify(pairFitAgain) === JSON.stringify(pairFit),
      { pairFit, pairBack, pairFull, pairFitAgain },
    );

    writeFileSync(join(repo, "docs/guide.md"), ["# Guide", "", "Intro.", "", "Old paragraph that goes away.", "", "## Usage", "", "Run it.", "", "![the card](../res/card.png)", ""].join("\n"));
    run(repo, ["git", "add", "-A"]);
    const mdFrom = JSON.parse(run(repo, ["bun", CLI, "version", "create", "--label", "guide", "--json"])).version.snapshot as string;
    writeFileSync(
      join(repo, "docs/guide.md"),
      ["# Guide", "", "Intro.", "", "## Usage", "", "Run it, then open the card:", "", "![the card](../res/card.png)", "", "![remote](https://example.com/remote.png)", "", "```ts", 'const card: string = "red";', "```", ""].join("\n"),
    );
    writeFileSync(join(repo, "res/card.png"), pngCard(240, 160, { bar: { y: 0, h: 30, color: [120, 40, 160, 255] } }));
    writeFileSync(join(repo, "docs/added.md"), "# Added\n\nA new page.\n");
    rmSync(join(repo, "docs/notes.md"));
    run(repo, ["git", "add", "-A"]);
    const mdTo = JSON.parse(run(repo, ["bun", CLI, "version", "create", "--label", "guide with a picture", "--json"])).version.snapshot as string;
    const mdV = JSON.parse(run(repo, ["bun", CLI, "status", "--json"])).versions as number;
    await b.eval(`location.hash = "#/compare/${mdV - 1}..${mdV}"; true`);
    await waitFor(`document.querySelectorAll(".md-toggle").length === 3`, 10000);
    const toggleOf = (path: string) => `[...document.querySelectorAll(".md-toggle")].find(t => t.closest("diffs-container")?.shadowRoot?.querySelector("[data-title]")?.textContent === ${JSON.stringify(path)})`;
    const clickIn = async (sel: string) => {
      for (let i = 0; i < 6; i++) {
        await b.eval(`document.querySelector(${JSON.stringify(sel)})?.scrollIntoView({ block: "center" }); true`);
        await sleep(350);
        const r = await rect(sel);
        if (r && r.y > 60 && r.y < 860) return click(sel);
      }
      return false;
    };
    const md = `document.querySelector('.md-view[data-file="docs/guide.md"]')`;
    const brokenBefore = await b.eval(`[...document.querySelectorAll(".codeview-host diffs-container")].filter(c => c.shadowRoot?.textContent.includes("VirtualizedFile")).map(c => c.shadowRoot.querySelector("[data-title]")?.textContent ?? "?")`);
    const pictures = await waitFor(`(() => { const i = [...${md}?.querySelectorAll("img") ?? []]; return i.length === 2 && i.every(x => x.complete && x.naturalWidth > 0) ? i.map(x => ({ side: x.closest(".md-cell").dataset.side, w: x.naturalWidth, src: x.getAttribute("src") })) : null; })()`, 10000);
    const mdToggle = await b.eval(`${toggleOf("docs/guide.md")}?.textContent`);
    const lit = await waitFor(`!!${md}.querySelector("pre.shiki")`, 8000);
    await sleep(500);
    const topOf = (sel: string) => `Math.round(${md}.querySelector(${JSON.stringify(sel)})?.getBoundingClientRect().top ?? -1)`;
    const rendered = await b.eval(`({
      changed: ["old", "new"].map(s => [...${md}.querySelectorAll('.md-cell[data-side="' + s + '"] .md-changed')].map(e => e.tagName.toLowerCase() + ":" + e.dataset.start)),
      level: [${topOf('.md-cell[data-side="old"] h2')}, ${topOf('.md-cell[data-side="new"] h2')}, ${topOf('.md-cell[data-side="old"] p[data-start="11"]')}, ${topOf('.md-cell[data-side="new"] p[data-start="9"]')}],
      facing: [...${md}.querySelector('.md-cell[data-side="old"] p[data-start="5"]').closest(".md-cell").nextElementSibling.classList].join(" "),
      words: { del: [...${md}.querySelectorAll('.md-cell[data-side="old"] p[data-start="9"] del')].map(e => e.textContent), ins: [...${md}.querySelectorAll('.md-cell[data-side="new"] p[data-start="7"] ins')].map(e => e.textContent) },
      remote: ${md}.querySelector(".md-image-off")?.textContent, outside: ${md}.querySelectorAll('img[src^="http"]').length, broken: [...document.querySelectorAll(".codeview-host diffs-container")].filter(c => c.shadowRoot?.textContent.includes("VirtualizedFile")).map(c => c.shadowRoot.querySelector("[data-title]")?.textContent ?? "?"), csp: window.__csp })`);
    await b.screenshot(join(OUT, "shots", "ui-check-markdown.png"));
    check(
      "a Markdown file opens rendered, old and new side by side: unchanged blocks level, what was removed red on the old side, what was added green on the new, the changed words marked, each side's picture from its own version",
      mdToggle.includes("code") && lit === true && pictures?.length === 2 && pictures.every((p: { w: number }) => p.w === 240) &&
        pictures.some((p: { side: string; src: string }) => p.side === "old" && p.src.includes(`sha=${mdFrom}`)) && pictures.some((p: { side: string; src: string }) => p.side === "new" && p.src.includes(`sha=${mdTo}`)) &&
        JSON.stringify(rendered.changed) === JSON.stringify([["p:5", "p:9"], ["p:7", "p:11", "div:13"]]) && rendered.level[0] === rendered.level[1] && rendered.level[2] === rendered.level[3] && rendered.level[0] > 0 &&
        JSON.stringify(rendered.words) === JSON.stringify({ del: ["."], ins: [", then open the card:"] }) &&
        rendered.facing.includes("md-empty") && rendered.broken.length + brokenBefore.length === 0 && (rendered.remote?.includes("https://example.com/remote.png") ?? false) && rendered.outside === 0 && rendered.csp.length === 0,
      { brokenBefore, mdToggle, pictures, mdFrom, mdTo, lit, rendered },
    );

    const oneSide = await waitFor(`(() => { const a = document.querySelector('.md-view[data-file="docs/added.md"]'); const d = document.querySelector('.md-view[data-file="docs/notes.md"]'); return a && d ? { added: [...a.querySelectorAll(".md-cell")].map(c => c.dataset.side), deleted: [...d.querySelectorAll(".md-cell")].map(c => c.dataset.side) } : null; })()`, 8000);
    check("an added Markdown file renders its new side only, a deleted one its old side", JSON.stringify(oneSide) === JSON.stringify({ added: ["new", "new"], deleted: ["old"] }), oneSide);

    await b.eval(`[...document.querySelectorAll(".compare-head .btn")].find(x => x.textContent === "unified").click(); true`);
    const unified = await waitFor(`(() => { const v = document.querySelector('.md-view.md-one[data-file="docs/guide.md"]'); return v ? { cells: [...v.querySelectorAll(".md-cell")].map(c => c.dataset.side + ":" + c.firstElementChild?.tagName.toLowerCase() + (c.firstElementChild?.dataset.start ?? "")), inline: v.querySelector('p[data-start="7"]')?.innerHTML } : null; })()`, 8000);
    check(
      "in unified view one column: unchanged blocks once, a block with a few words changed once with them struck through and inserted, a removed block in its place",
      JSON.stringify(unified?.cells) === JSON.stringify(["new:h11", "new:p3", "old:p5", "new:h25", "new:p7", "new:p9", "new:p11", "new:div13"]) && unified.inline === "Run it<del>.</del><ins>, then open the card:</ins>",
      unified,
    );
    await b.eval(`[...document.querySelectorAll(".compare-head .btn")].find(x => x.textContent === "split").click(); true`);
    await waitFor(`${md}?.classList.contains("md-split") && ${md}.querySelector("pre.shiki")`, 8000);
    await sleep(500);

    await b.eval(`${md}.querySelector('.md-cell[data-side="new"] p[data-start="7"]').scrollIntoView({ block: "center" }); true`);
    await sleep(400);
    await clickIn(`.md-view[data-file="docs/guide.md"] .md-cell[data-side="new"] p[data-start="7"]`);
    const clicked = await waitFor(`(() => { const c = [...document.querySelectorAll(".md-view .md-cursor")].map(e => e.closest(".md-cell").dataset.side + ":" + e.dataset.start); return c.length ? c : null; })()`, 3000);
    const hoverAt = await rect(`.md-view[data-file="docs/guide.md"] .md-cell[data-side="new"] p[data-start="7"]`);
    await pointer([{ type: "pointerMove", x: hoverAt!.x, y: hoverAt!.y }]);
    await waitFor(`document.querySelector(".md-gutter .md-plus")`, 3000);
    await click(".md-gutter .md-plus");
    const box = await waitFor(`(() => { const n = document.querySelector(".md-view .new-thread .note"); return n && document.activeElement?.tagName === "TEXTAREA" ? { note: n.textContent, after: n.closest(".md-threads").previousElementSibling?.dataset.start } : null; })()`, 3000);
    await keys(..."why a colon?");
    await b.eval(`[...document.querySelectorAll(".md-view .new-thread button")].find(x => x.textContent.includes("Save draft")).click(); true`);
    const mdCard = await waitFor(`(() => { const c = document.querySelector('.md-view .md-cell[data-side="new"] p[data-start="7"]'); const m = c?.nextElementSibling?.querySelector(".thread-mini"); return m && c.classList.contains("md-thread") ? m.dataset.thread : null; })()`, 8000);
    const blockThread = mdCard ? JSON.parse(run(repo, ["bun", CLI, "thread", "show", String(mdCard), "--as", "reviewer", "--json"])).thread : null;
    check(
      "a click on a rendered block puts the cursor on it; its + starts a thread on the block's lines, shown on the block like a thread on lines",
      JSON.stringify(clicked) === JSON.stringify(["new:7"]) && (box?.note.includes("lines 7") ?? false) && box?.after === "7" && blockThread?.range.start === 7 && blockThread.range.end === 7 && blockThread.side === "new",
      { clicked, box, mdCard, range: blockThread?.range, side: blockThread?.side },
    );

    const stops = () => b.eval(`[...document.querySelectorAll(".md-view .md-cursor")].map(e => e.closest(".md-cell").dataset.side + ":" + e.dataset.start)`) as Promise<string[]>;
    await b.eval(`document.activeElement?.blur(); true`);
    await b.eval(`${md}.querySelector('.md-cell[data-side="new"] h1').scrollIntoView({ block: "center" }); true`);
    await sleep(400);
    await clickIn(`.md-view[data-file="docs/guide.md"] .md-cell[data-side="new"] h1`);
    await sleep(200);
    await keys("j");
    await sleep(200);
    const afterJ = await stops();
    await keys("j");
    await sleep(200);
    const afterJJ = await stops();
    await keys("]", "c");
    await sleep(300);
    const nextChange = await stops();
    await keys("]", "c");
    await sleep(300);
    const nextChange2 = await stops();
    await keys("[", "c");
    await sleep(300);
    const prevChange = await stops();
    for (let i = 0; i < 6; i++) {
      await keys("]", "t");
      await sleep(400);
      if (await b.eval(`!!document.querySelector('.md-view .thread-mini.focused[data-thread="${mdCard}"]')`)) break;
    }
    const onThread = await stops();
    await keys(KEY.Enter);
    const mdOpened = await waitFor(`location.hash === "#/thread/${mdCard}" ? location.hash : null`, 5000);
    check(
      "in the rendered view j/k step over the blocks and ]c/[c over the changed ones, both sides in reading order; ]t goes to the block of a thread, Enter opens it",
      JSON.stringify([afterJ, afterJJ, nextChange, nextChange2, prevChange, onThread]) === JSON.stringify([["old:3", "new:3"], ["old:5"], ["old:9"], ["new:11"], ["old:9"], ["new:7"]]) && !!mdOpened,
      { afterJ, afterJJ, nextChange, nextChange2, prevChange, onThread, mdOpened },
    );

    await b.eval(`location.hash = "#/compare/${mdV - 1}..${mdV}"; true`);
    await waitFor(`${md}?.querySelector("[data-stop]")`, 8000);
    await sleep(500);
    await b.eval(`${md}.querySelector('.md-cell[data-side="old"] p[data-start="5"]').scrollIntoView({ block: "center" }); true`);
    await sleep(400);
    await clickIn(`.md-view[data-file="docs/guide.md"] .md-cell[data-side="old"] p[data-start="5"]`);
    await keys("i");
    const oldBox = await waitFor(`document.querySelector(".md-view .new-thread .note")?.textContent ?? null`, 3000);
    await keys(KEY.Escape);
    await sleep(150);
    await keys(KEY.Escape);
    const mdClosed = await waitFor(`!document.querySelector(".md-view .new-thread")`, 3000);
    const jumpAt = await rect(`.md-view[data-file="docs/guide.md"] .md-cell[data-side="new"] p[data-start="7"]`);
    await pointer([{ type: "pointerMove", x: jumpAt!.x, y: jumpAt!.y }]);
    await waitFor(`document.querySelector(".md-gutter .md-jump")`, 3000);
    const before7 = await b.eval(`Math.round(${md}.querySelector('.md-cell[data-side="new"] p[data-start="7"]').getBoundingClientRect().top)`);
    await click(".md-gutter .md-jump");
    const jumped = await waitFor(`(() => { const c = [...document.querySelectorAll(".codeview-host diffs-container")].find(c => c.shadowRoot.textContent.includes("Run it, then open the card")); const rows = c ? [...c.shadowRoot.querySelectorAll('[data-content] > [data-stet-mark~="cursor"]')] : []; return rows.length ? { rows: rows.map(r => r.getAttribute("data-line-type") + ":" + r.getAttribute("data-line")), top: Math.round(rows.find(r => r.getAttribute("data-line") === "7")?.getBoundingClientRect().top ?? -1), toggle: ${toggleOf("docs/guide.md")}?.textContent } : null; })()`, 8000);
    // where the line ends up once the switch is over: the copy gone and the line still for ten frames
    await waitFor(`!document.querySelector(".view-fade")`, 3000);
    const jumpSettled = await b.eval(`new Promise(done => {
      const top = () => { const c = [...document.querySelectorAll(".codeview-host diffs-container")].find(c => c.shadowRoot.textContent.includes("Run it, then open the card")); const r = c && [...c.shadowRoot.querySelectorAll('[data-content] > [data-stet-mark~="cursor"]')].find(r => r.getAttribute("data-line") === "7"); return r ? Math.round(r.getBoundingClientRect().top) : null; };
      let last = top(), still = 0, frames = 0;
      const f = () => { const now = top(); still = now === last ? still + 1 : 0; last = now; if (still >= 10 || ++frames > 180) done(now); else requestAnimationFrame(f); };
      requestAnimationFrame(f);
    })`);
    check(
      "i comments on the block under the cursor, on its side (a removed block: the old lines); its ‹/› shows the block's lines in the code where the block was, with the cursor on them",
      (oldBox?.includes("removed lines") ?? false) && (oldBox?.includes("lines 5") ?? false) && !!mdClosed && !!jumped && jumped.rows.includes("change-addition:7") && jumped.toggle.includes("rendered") && Math.abs(jumpSettled - before7) <= 3,
      { oldBox, mdClosed, jumped, before7, jumpSettled },
    );

    await b.eval(`document.activeElement?.blur(); ${toggleOf("docs/guide.md")}.click(); true`);
    await waitFor(`${md}?.querySelector("[data-stop]")`, 8000);
    const findIn = async (q: string) => {
      await b.eval(`document.activeElement?.blur(); true`);
      await keys("/");
      await waitFor(`document.activeElement?.tagName === "INPUT"`, 3000);
      await b.eval(`(() => { const i = document.activeElement; i.value = ${JSON.stringify(q)}; i.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
      await sleep(700);
      await b.eval(`document.activeElement?.blur(); true`);
      await keys("n");
      await sleep(1200);
      return b.eval(`({ cursor: [...document.querySelectorAll(".md-view .md-cursor")].map(e => e.closest(".md-view").dataset.file + ":" + e.closest(".md-cell").dataset.side + ":" + e.dataset.start), current: [...(CSS.highlights.get("stet-hit-current") ?? [])].map(r => r.toString() + (r.startContainer.parentElement?.closest(".md-view") ? "@rendered" : "@code")), rendered: !!${md}, toast: document.querySelector(".toast")?.textContent ?? null })`);
    };
    const inText = await findIn("open the card");
    await b.eval(`window.__faded = false; window.__fadeSeen = new MutationObserver(() => { if (document.querySelector(".view-fade")) window.__faded = true; }); window.__fadeSeen.observe(document.body, { childList: true }); true`);
    const inSource = await findIn("card.png");
    const sourceFaded = await b.eval(`(() => { window.__fadeSeen.disconnect(); return window.__faded; })()`);
    check(
      "search finds a match in the rendered text: it is highlighted there and the cursor goes to its block; a match only in the Markdown source (a picture's path) shows that file as code, fading the rendered view out, and says so",
      JSON.stringify(inText.cursor) === JSON.stringify(["docs/guide.md:new:7"]) && inText.current.includes("open the card@rendered") && inText.rendered &&
        !inSource.rendered && inSource.current.some((c: string) => c === "card.png@code") && (inSource.toast?.includes("Markdown source") ?? false) && sourceFaded === true,
      { inText, inSource, sourceFaded },
    );

    run(repo, ["bun", CLI, "config", "set", "compare.markdown", "code"]);
    await b.navigate("about:blank");
    await b.navigate(url);
    await b.eval(`location.hash = "#/compare/${mdV - 1}..${mdV}"; true`);
    await waitFor(`document.querySelectorAll(".md-toggle").length === 3`, 10000);
    await sleep(800);
    const asCode = await b.eval(`({ views: document.querySelectorAll(".md-view").length, toggle: ${toggleOf("docs/guide.md")}?.textContent })`);
    run(repo, ["bun", CLI, "config", "set", "compare.markdown", "--unset"]);
    await b.navigate("about:blank");
    await b.navigate(url);
    await b.eval(csp);
    await b.eval(`location.hash = "#/compare/${mdV - 1}..${mdV}"; true`);
    const asRendered = await waitFor(`document.querySelectorAll(".md-view").length === 3 ? ${toggleOf("docs/guide.md")}?.textContent : null`, 10000);
    check("stet config set compare.markdown code opens Markdown files as code; unset, they open rendered", asCode.views === 0 && (asCode.toggle?.includes("rendered") ?? false) && (asRendered?.includes("code") ?? false), { asCode, asRendered });

    const longMd = (v: number) =>
      Array.from({ length: 40 }, (_, i) => {
        const part = [`## Part ${i + 1}`, "", `Paragraph ${i + 1} of the long page, version ${v}${i % 6 === 2 ? ", with a tail long enough to wrap onto a second line in a narrow column of the split view" : ""}.`, ""];
        if (i === 12) part.push(...Array.from({ length: 12 }, (_, k) => `Tall line ${k + 1} of the tall paragraph${k % 2 ? `, version ${v}` : ""} that goes on`), "");
        if (i === 18) part.push("| Key | Value | Note |", "|---|---|---|", ...Array.from({ length: 10 }, (_, k) => `| key${k + 1} | value ${k % 3 ? v : 1} | note ${k + 1} |`), "");
        return part.join("\n");
      }).join("\n");
    // the real UI reference against an older wording of a few of its paragraphs
    const uiNow = readFileSync(join(ROOT, "docs/ui.md"), "utf8");
    const uiThen = uiNow
      .replace("## Markdown\n\n", "## Markdown\n\nRendered Markdown, in short.\n\n")
      .replace("block facing block", "next to each other")
      .replace("Threads are on lines here too.", "Threads are on lines.")
      .replace(/\nSearch reads the rendered text[^]*?\n\n/, "\n");
    // a README: two small changes far apart, a list and a table in the long unchanged middle
    const readmeMd = (v: number) => {
      const out = ["# Project", "", `Intro paragraph, version ${v === 1 ? "one" : "two"} of the project page.`, ""];
      for (let i = 1; i <= 60; i++) {
        out.push(`## Section ${i}`, "", `Text of section ${i}, the same in every version, long enough to wrap onto a second line in a narrow column of the page.`, "");
        if (i === 20) out.push(...Array.from({ length: 8 }, (_, k) => `- item ${k + 1} of the list in section ${i}`), "");
        if (i === 40) out.push("| Key | Value |", "|---|---|", ...Array.from({ length: 8 }, (_, k) => `| key${k + 1} | value ${k + 1} |`), "");
      }
      out.push("## Last", "", `Closing paragraph, version ${v === 1 ? "one" : "two"}.`, "");
      return out.join("\n");
    };
    const listMd = (v: number) =>
      (v === 1
        ? ["- Cart with items", "- Pay by card", "- Order history", "", "| Setting | Default |", "|---|---|", "| port | 8080 |", "| cache | **off** |", ""]
        : ["- Cart with items", "- Pay by card or by invoice", "- Order history", "- Promo codes", "", "| Setting | Default |", "|---|---|", "| port | 8080 |", "| cache | 64 MB |", "| theme | dark |", ""]
      ).join("\n");
    const foldsMd = (v: number) => Array.from({ length: 30 }, (_, i) => `Paragraph ${i + 1}${i === 0 || i === 29 ? `, version ${v}` : ""}.\n\n\n`).join("");
    writeFileSync(join(repo, "docs/long.md"), longMd(1));
    writeFileSync(join(repo, "docs/folds.md"), foldsMd(1));
    writeFileSync(join(repo, "docs/list.md"), listMd(1));
    writeFileSync(join(repo, "docs/ui.md"), uiThen);
    writeFileSync(join(repo, "docs/readme.md"), readmeMd(1));
    run(repo, ["git", "add", "-A"]);
    run(repo, ["bun", CLI, "version", "create", "--label", "long page", "--json"]);
    writeFileSync(join(repo, "docs/long.md"), longMd(2));
    writeFileSync(join(repo, "docs/folds.md"), foldsMd(2));
    writeFileSync(join(repo, "docs/list.md"), listMd(2));
    writeFileSync(join(repo, "docs/ui.md"), uiNow);
    writeFileSync(join(repo, "docs/readme.md"), readmeMd(2));
    run(repo, ["git", "add", "-A"]);
    run(repo, ["bun", CLI, "version", "create", "--label", "long page changed", "--json"]);
    const longV = JSON.parse(run(repo, ["bun", CLI, "status", "--json"])).versions as number;
    const lmd = `document.querySelector('.md-view[data-file="docs/list.md"]')`;
    await b.eval(`location.hash = "#/compare/${longV - 1}..${longV}?file=docs/list.md"; true`);
    await waitFor(`${lmd}?.querySelector("[data-stop]")`, 10000);
    await sleep(1800);
    const lined = await b.eval(`(() => { const top = (s, t) => Math.round([...${lmd}.querySelectorAll('.md-cell[data-side="' + s + '"] li, .md-cell[data-side="' + s + '"] tr')].find(e => e.textContent.trim().startsWith(t))?.getBoundingClientRect().top ?? -1); return {
      items: ["Cart with items", "Pay by card", "Order history"].map(t => top("new", t) > 0 && top("old", t) > 0 ? top("new", t) - top("old", t) : NaN),
      rows: ["port", "cache"].map(t => top("new", t) > 0 && top("old", t) > 0 ? top("new", t) - top("old", t) : NaN),
      gaps: [...${lmd}.querySelectorAll(".md-gap")].map(g => { const facing = [...${lmd}.querySelectorAll('.md-cell[data-side="new"] li, .md-cell[data-side="new"] tr')].find(e => e.textContent.trim().startsWith(g.tagName === "LI" ? "Promo" : "theme")); return g.tagName.toLowerCase() + ":" + Math.round(g.getBoundingClientRect().top - (facing?.getBoundingClientRect().top ?? NaN)) + ":" + g.parentElement.tagName; }),
      words: [...${lmd}.querySelectorAll("del, ins")].map(e => e.tagName.toLowerCase() + ":" + e.textContent) }; })()`);
    check(
      "inside a changed list or table, items and rows face each other: level, the changed words marked, an added one facing an empty slot",
      JSON.stringify(lined.items) === "[0,0,0]" && JSON.stringify(lined.rows) === "[0,0]" && JSON.stringify(lined.gaps) === JSON.stringify(["li:0:UL", "tr:0:TBODY"]) &&
        JSON.stringify(lined.words) === JSON.stringify(["ins:or by invoice", "del:off", "ins:64 MB"]),
      lined,
    );

    const onLine = (line: number, body: string) => JSON.parse(run(repo, ["bun", CLI, "comment", "add", "--file", "docs/list.md", "--range", `${line}-${line}`, "--at", String(longV), "--body", body, "--as", "reviewer", "--json"])).id as number;
    const onRows = [onLine(8, "which port?"), onLine(9, "why 64 MB?"), onLine(2, "invoices how?")];
    // where each card is: what stands before and after its slot, how far below its row, and whether the facing slot is level
    const cardsAt = () =>
      b.eval(`(() => { const v = ${lmd}; if (!v) return null; const ids = ${JSON.stringify(onRows)}; return ids.map(id => {
        const mini = v.querySelector('.md-slot .thread-mini[data-thread="' + id + '"]'); if (!mini) return null;
        const slot = mini.closest(".md-slot"); const cell = slot.closest(".md-cell"); const before = slot.previousElementSibling; const after = slot.nextElementSibling;
        const rows = (e) => e ? [...e.querySelectorAll(":scope > * > tr, :scope > li")].map(r => r.textContent.trim().split(/\\s+/)[0]) : [];
        const last = before?.tagName === "TABLE" ? [...before.querySelectorAll("tr")].pop() : before?.lastElementChild;
        const facing = [...v.querySelectorAll('.md-cell[data-row="' + cell.dataset.row + '"]')].find(c => c !== cell)?.querySelector('.md-slot[data-pair="' + slot.dataset.pair + '"]');
        return { before: rows(before).join("|"), after: rows(after).join("|"), gap: Math.round(mini.getBoundingClientRect().top - last.getBoundingClientRect().bottom), facing: facing ? Math.round(facing.getBoundingClientRect().top - slot.getBoundingClientRect().top) : null };
      }); })()`);
    const inSplit = (await waitFor(`${lmd}?.querySelectorAll(".md-slot .thread-mini").length === 3`, 10000)) ? await cardsAt() : null;
    await b.eval(`[...document.querySelectorAll(".compare-head .btn")].find(x => x.textContent === "unified").click(); true`);
    await sleep(800);
    await b.eval(`[...document.querySelectorAll(".side-tabs button")].find(x => x.textContent.startsWith("Files")).click(); true`);
    await sleep(200);
    await b.eval(`[...document.querySelectorAll(".file-row")].find(r => r.textContent.includes("list.md")).querySelector(".file-link").click(); true`);
    const inUnified = (await waitFor(`document.querySelector('.md-view.md-one[data-file="docs/list.md"]')?.querySelectorAll(".md-slot .thread-mini").length === 3`, 10000)) ? await cardsAt() : null;
    // the jump to the file settles its scroll for 1.4 s
    await sleep(1600);
    await b.eval(`[...${lmd}.querySelectorAll("tr")].find(r => r.textContent.trim().startsWith("cache"))?.scrollIntoView({ block: "center" }); true`);
    await sleep(300);
    const once = await b.eval(`(() => { const v = ${lmd}; const row = (t) => [...v.querySelectorAll("tr")].find(r => r.textContent.trim().startsWith(t)); const cache = row("cache"); const first = cache?.firstElementChild; const r = first?.getBoundingClientRect(); return {
      cells: [...v.querySelectorAll(".md-cell")].map(c => c.dataset.side),
      cache: cache ? [...cache.querySelectorAll("td")].map(td => td.innerHTML) : null,
      added: [...v.querySelectorAll("li.md-changed, tr.md-changed")].map(e => e.textContent.trim().split(/\\s+/)[0]),
      item: [...v.querySelectorAll("li")].find(e => e.textContent.startsWith("Pay by card"))?.innerHTML,
      bar: r ? { pseudo: getComputedStyle(first, "::before").width, hit: document.elementsFromPoint(r.left - 10, r.top + r.height / 2).includes(first), at: [Math.round(r.left), Math.round(r.top)] } : null,
    }; })()`);
    await b.screenshot(join(OUT, "shots", "ui-check-markdown-unified-table.png"));
    check(
      "in unified view a changed list and table show once: changed words in the text, the removed bold value still bold, added items and rows marked, a changed row's bar in the gutter",
      JSON.stringify(once.cells) === JSON.stringify(["new", "new"]) && JSON.stringify(once.cache) === JSON.stringify(["cache", "<del><strong>off</strong></del><ins>64 MB</ins>"]) &&
        JSON.stringify(once.added) === JSON.stringify(["Pay", "Promo", "cache", "theme"]) && once.item === "Pay by card <ins>or by invoice</ins>" && once.bar?.pseudo === "3px" && once.bar.hit,
      once,
    );
    await b.eval(`[...document.querySelectorAll(".compare-head .btn")].find(x => x.textContent === "split").click(); true`);
    await sleep(800);
    const wantRows = (cards: { before: string; after: string; gap: number }[] | null) =>
      !!cards &&
      cards[0]!.before === "Setting|port" && cards[0]!.after === "Setting|cache" &&
      cards[1]!.before === "Setting|cache" && cards[1]!.after === "Setting|theme" &&
      cards[2]!.before === "Cart|Pay" && cards[2]!.after === "Order|Promo" &&
      cards.every((c) => c.gap >= 0 && c.gap <= 16);
    check(
      "a thread on a table row or a list item has its card right under the row: the table goes on below with its header again, the list from the next item; in split view the other side breaks level with it",
      wantRows(inSplit) && inSplit!.every((c: { facing: number | null }) => c.facing !== null && Math.abs(c.facing) <= 2) && wantRows(inUnified),
      { inSplit, inUnified },
    );

    // The first text in view stays where it was when a file switches between rendered and code: in the page, the same
    // rules the switch follows, to know which line or block it should be and where.
    await b.eval(`
      window.__h = () => document.querySelector(".codeview-host");
      window.__band = () => __h().getBoundingClientRect().top + 48;
      window.__md = (f) => document.querySelector('.md-view[data-file="' + f + '"]');
      window.__item = (f) => [...document.querySelectorAll(".codeview-host diffs-container")].find(c => c.shadowRoot?.querySelector("[data-title]")?.textContent === f);
      window.__rtop = (f) => { const band = __band(); const hb = __h().getBoundingClientRect(); let best = null; for (const e of __md(f).querySelectorAll("[data-stop]")) { const r = e.getBoundingClientRect(); if (!r.height || r.bottom <= band || r.top >= hb.bottom) continue; const isNew = e.closest(".md-cell").dataset.side !== "old"; if (!best || r.top < best.r.top - 0.5 || (Math.abs(r.top - best.r.top) <= 0.5 && !best.isNew && isNew)) best = { e, r, isNew }; } if (!best) return null; const start = +best.e.dataset.start, n = +best.e.dataset.end - start + 1; const k = Math.min(n - 1, Math.floor(Math.min(1, Math.max(0, (band - best.r.top) / best.r.height)) * n)); return { side: best.isNew ? "additions" : "deletions", line: start + k, y: best.r.top - hb.top + (k / n) * best.r.height }; };
      window.__row = (f, side, line) => { const c = __item(f); if (!c) return null; let best = null; for (const col of c.shadowRoot.querySelectorAll(side === "additions" ? "code[data-additions]" : "code[data-deletions]")) for (const r of col.querySelectorAll(":scope > [data-content] > [data-line]")) { const n = +r.getAttribute("data-line"); if (!best || Math.abs(n - line) < Math.abs(best.n - line)) best = { r, n }; } return best?.r ?? null; };
      window.__ctop = (f) => { const c = __item(f); const band = __band(); const hb = __h().getBoundingClientRect(); let best = null; for (const col of c.shadowRoot.querySelectorAll("code[data-code]")) { const add = !col.hasAttribute("data-deletions"); for (const r of col.querySelectorAll(":scope > [data-content] > [data-line]")) { const b = r.getBoundingClientRect(); if (!b.height || b.bottom <= band || b.top >= hb.bottom) continue; if (!best || b.top < best.b.top - 0.5 || (Math.abs(b.top - best.b.top) <= 0.5 && !best.add && add)) best = { r, b, add }; } } return best ? { side: best.add ? "additions" : "deletions", line: +best.r.getAttribute("data-line"), y: best.b.top - hb.top } : null; };
      window.__block = (f, side, line) => { const cell = side === "deletions" ? "old" : "new"; let best = null; for (const e of __md(f)?.querySelectorAll('.md-cell[data-side="' + cell + '"] [data-stop]') ?? []) { const s = +e.dataset.start, en = +e.dataset.end; if (s <= line && line <= en && (!best || en - s < best.en - best.s)) best = { e, s, en }; } if (!best) for (const e of __md(f)?.querySelectorAll('.md-cell[data-side="' + cell + '"] [data-stop]') ?? []) if (+e.dataset.start <= line) best = { e, s: +e.dataset.start, en: +e.dataset.end }; return best; };
      window.__share = (f, side, line) => { const b = __block(f, side, line); if (!b) return null; const r = b.e.getBoundingClientRect(); return r.top - __h().getBoundingClientRect().top + Math.min(1, (line - b.s) / (b.en - b.s + 1)) * r.height; };
      window.__cursorAt = (f) => { const e = __md(f)?.querySelector(".md-cursor"); if (e) return "block " + e.dataset.start; const r = __item(f)?.shadowRoot?.querySelector('[data-content] > [data-stet-mark~="cursor"]'); return r ? "line " + r.getAttribute("data-line") : null; };
      true`);
    // every frame for 2 s after the click: the scroll position, where the anchored text is, the copy of the old view
    // laid over the switch (its opacity, -1 when there is none) and the time
    type Frame = [number, number | null, number, number];
    const traced = (file: string, anchor: string) =>
      b.eval(`new Promise(done => {
        const t0 = performance.now();
        const rec = [];
        const f = () => { const y = (() => { ${anchor} })(); const o = document.querySelector(".view-fade"); rec.push([Math.round(__h().scrollTop), y === null || y === undefined ? null : Math.round(y), o ? Math.round(+getComputedStyle(o).opacity * 100) / 100 : -1, Math.round(performance.now() - t0)]); if (performance.now() - t0 < 2000) requestAnimationFrame(f); else done(rec); };
        ${toggleOf(file)}.click();
        requestAnimationFrame(f);
      })`) as Promise<Frame[]>;
    // the copy is there from the first frame and dims at once; once the new view is placed it fades out from half its
    // opacity for about 200 ms, and is gone
    const faded = (rec: Frame[]) => {
      const on = rec.filter((r) => r[2] !== -1);
      const dim = rec.find((r) => r[2] !== -1 && r[2] <= 0.9)?.[3] ?? null;
      const out = rec.find((r) => r[2] !== -1 && r[2] < 0.45)?.[3] ?? null;
      const gone = rec.find((r, i) => i > 0 && r[2] === -1 && rec[i - 1]![2] !== -1)?.[3] ?? null;
      const ok =
        rec[0]![2] > 0.9 && dim !== null && dim - rec[0]![3] <= 150 && out !== null && gone !== null && gone - out >= 100 && gone - out <= 300 && gone <= 700 && on.every((r) => r[3] < gone);
      return { ok, dim, out, gone };
    };
    // after the frame that first shows the text where it was, the page may settle a little, but not shake
    const steady = (rec: Frame[], y: number) => {
      const first = rec.findIndex((r) => r[1] !== null && Math.abs(r[1] - y) <= 4);
      const later = rec.slice(Math.max(first, 0)).flatMap((r, i, a) => (i > 0 && r[0] !== a[i - 1]![0] ? [Math.abs(r[0] - a[i - 1]![0])] : []));
      const end = rec[rec.length - 1]![1];
      return { drift: end === null ? null : Math.round(end - y), ok: first !== -1 && later.length <= 2 && later.every((d) => d <= 16) && end !== null && Math.abs(end - y) <= 4, moves: later.length };
    };
    const places: [string, string, string, number, boolean][] = [
      ["docs/long.md", "the top of a block", "Paragraph 8 ", 0, false],
      ["docs/long.md", "the middle of a tall paragraph", "Tall line 1 ", 0.5, false],
      ["docs/long.md", "a table row", "key5", 0.3, false],
      ["docs/long.md", "the cursor far above", "Paragraph 22 ", 0.05, true],
      ["docs/ui.md", "docs/ui.md: a heading", "Markdown", 0, false],
      ["docs/ui.md", "docs/ui.md: the middle of a paragraph", "In split view the old and the new version", 0.5, false],
      ["docs/ui.md", "docs/ui.md: the cursor far above", "Threads are on lines here too", 0.2, true],
    ];
    const drifts: Record<string, unknown> = {};
    let held = true;
    let fadedAll = true;
    for (const [file, name, text, frac, far] of places) {
      await b.eval(`[...document.querySelectorAll(".side-tabs button")].find(x => x.textContent.startsWith("Files")).click(); true`);
      await sleep(150);
      await b.eval(`[...document.querySelectorAll(".file-row")].find(r => r.querySelector(".file-name")?.textContent === ${JSON.stringify(file.split("/").pop())}).querySelector(".file-link").click(); true`);
      await waitFor(`__md(${JSON.stringify(file)})?.querySelector("[data-stop]")`, 10000);
      await sleep(1200);
      if (far) {
        await b.eval(`(() => { const e = __md(${JSON.stringify(file)}).querySelector('.md-cell[data-side="new"] [data-stop]'); e.scrollIntoView({ block: "center" }); return true; })()`);
        await sleep(300);
        await clickIn(`.md-view[data-file="${file}"] .md-cell[data-side="new"] [data-stop="0"]`);
        await sleep(200);
      }
      const cursorBefore = await b.eval(`__cursorAt(${JSON.stringify(file)})`);
      await b.eval(`(() => { const e = [...__md(${JSON.stringify(file)}).querySelectorAll('.md-cell[data-side="new"] [data-stop]')].find(x => x.textContent.trim().startsWith(${JSON.stringify(text)})); const r = e.getBoundingClientRect(); __h().scrollTop += r.top - __band() + ${frac} * r.height; return true; })()`);
      await sleep(600);
      const a = await b.eval(`__rtop(${JSON.stringify(file)})`);
      const toCodeFrames = await traced(file, `const r = __row(${JSON.stringify(file)}, "${a.side}", ${a.line}); return r ? r.getBoundingClientRect().top - __h().getBoundingClientRect().top : null;`);
      const toCode = { ...steady(toCodeFrames, a.y), fade: faded(toCodeFrames) };
      await sleep(200);
      const cursorCode = await b.eval(`__cursorAt(${JSON.stringify(file)})`);
      const c = await b.eval(`__ctop(${JSON.stringify(file)})`);
      const toRenderedFrames = await traced(file, `return __share(${JSON.stringify(file)}, "${c.side}", ${c.line});`);
      const toRendered = { ...steady(toRenderedFrames, c.y), fade: faded(toRenderedFrames) };
      await sleep(300);
      const cursorAfter = await b.eval(`__cursorAt(${JSON.stringify(file)})`);
      drifts[name] = { toCode, toRendered, ...(far ? { cursor: [cursorBefore, cursorCode, cursorAfter] } : {}) };
      console.log(`drift ${name}: ${JSON.stringify(drifts[name])}`);
      held &&= toCode.ok && toRendered.ok && (!far || (cursorBefore !== null && cursorAfter === cursorBefore && cursorCode !== null));
      fadedAll &&= toCode.fade.ok && toRendered.fade.ok;
    }
    check(
      "switching a long Markdown file between rendered and code keeps the first text in view where it was (a block's top, the middle of a tall paragraph, a table row), without shaking; a cursor far away stays where it is",
      held,
      drifts,
    );
    check(
      "a copy of the old view covers the switch from its first frame and dims at once, fades out in about 200 ms once the new view is in place, then is gone",
      fadedAll,
      Object.fromEntries(Object.entries(drifts).map(([k, v]) => [k, [(v as { toCode: { fade: unknown } }).toCode.fade, (v as { toRendered: { fade: unknown } }).toRendered.fade]])),
    );
    // input reaches the new view at once and takes the copy away; with reduced motion there is no copy
    const longFile = JSON.stringify("docs/long.md");
    await b.eval(`[...document.querySelectorAll(".file-row")].find(r => r.querySelector(".file-name")?.textContent === "long.md").querySelector(".file-link").click(); true`);
    await waitFor(`__md(${longFile})?.querySelector("[data-stop]")`, 10000);
    await sleep(1000);
    await clickIn(`.md-view[data-file="docs/long.md"] .md-cell[data-side="new"] [data-stop="12"]`);
    await sleep(300);
    await b.eval(`document.activeElement?.blur(); true`);
    const keyFrom = await b.eval(`__cursorAt(${longFile})`);
    await b.eval(`${toggleOf("docs/long.md")}.click(); true`);
    const copyThere = await b.eval(`!!document.querySelector(".view-fade")`);
    await keys("j");
    const afterKey = await b.eval(`({ copy: !!document.querySelector(".view-fade"), cursor: __cursorAt(${longFile}) })`);
    await sleep(600);
    const keySettled = await b.eval(`__cursorAt(${longFile})`);
    await keys("k");
    await sleep(200);
    const keyBack = await b.eval(`__cursorAt(${longFile})`);
    await b.eval(`window.__matchMedia = window.matchMedia; window.matchMedia = (q) => /reduced-motion/.test(q) ? { matches: true, media: q, addEventListener() {}, removeEventListener() {} } : window.__matchMedia(q); true`);
    const reduced = (await traced("docs/long.md", "return 0;")).filter((r) => r[2] !== -1).length;
    await b.eval(`window.matchMedia = window.__matchMedia; true`);
    await sleep(600);
    check(
      "a key right after the switch moves the cursor in the new view and takes the copy away; with prefers-reduced-motion there is no copy",
      copyThere && !afterKey.copy && keySettled !== null && keyBack !== null && keyBack !== keySettled && /^line /.test(keySettled) && reduced === 0,
      { copyThere, keyFrom, afterKey, keySettled, keyBack, reducedFrames: reduced },
    );
    const long = `document.querySelector('.md-view[data-file="docs/long.md"]')`;
    await b.eval(`[...document.querySelectorAll(".file-row")].find(r => r.querySelector(".file-name")?.textContent === "long.md").querySelector(".file-link").click(); true`);
    await waitFor(`${long}?.querySelector("[data-stop]")`, 10000);
    await sleep(1200);
    await clickIn(`.md-view[data-file="docs/long.md"] .md-cell[data-side="new"] [data-stop="40"]`);
    await sleep(200);
    await b.eval(`document.activeElement?.blur(); true`);
    const docTop = (e: string) => `Math.round(${e}.getBoundingClientRect().top + document.querySelector(".codeview-host").scrollTop)`;
    const halfFrom = await b.eval(`(() => { const e = ${long}.querySelector(".md-cursor"); return e ? ${docTop("e")} : null; })()`);
    const halfStart = await b.eval(`+(${long}.querySelector(".md-cursor")?.dataset.start ?? 0)`);
    await chord([KEY.Control], "d");
    await sleep(600);
    const halfTo = await b.eval(`(() => { const e = ${long}.querySelector(".md-cursor"); return e ? { top: ${docTop("e")}, start: +e.dataset.start } : null; })()`);
    const screen = await b.eval(`document.querySelector(".codeview-host").clientHeight`);
    check(
      "Ctrl+d in a rendered file moves the cursor about half a screen down, not a fixed number of blocks",
      halfFrom !== null && !!halfTo && halfTo.start > halfStart && halfTo.top - halfFrom >= screen / 2 - 10 && halfTo.top - halfFrom <= screen / 2 + 250,
      { halfFrom, halfTo, screen },
    );

    // A thread on a Markdown file: its page shows the thread's code rendered as well, with the same toggle.
    const mdThread = JSON.parse(run(repo, ["bun", CLI, "comment", "add", "--file", "docs/long.md", "--range", "11-11", "--at", String(longV - 1), "--body", "is paragraph 3 right?", "--as", "reviewer", "--json"])).id as number;
    const tmd = `document.querySelector(".code-area .md-view")`;
    const threadMd = () =>
      b.eval(`(() => { const v = ${tmd}; return {
        toggle: document.querySelector(".code-label .md-toggle")?.textContent ?? null,
        rendered: !!v,
        code: !!document.querySelector(".code-area diffs-container"),
        split: v?.classList.contains("md-split") ?? null,
        focus: v ? [...v.querySelectorAll(".md-thread-focus")].map(e => e.closest(".md-cell").dataset.side + ":" + e.textContent.trim().slice(0, 11)) : [],
        marker: !!v?.querySelector(".md-threads .thread-marker"),
        words: v ? [...v.querySelectorAll(".md-thread-focus :is(del, ins)")].map(e => e.tagName.toLowerCase() + ":" + e.textContent) : [],
        replacementWords: v ? [...v.querySelectorAll('.md-cell[data-side="new"] [data-start="11"] ins')].map(e => e.textContent) : [],
        folds: v ? v.querySelectorAll(".md-fold").length : 0,
      }; })()`);
    const stepButton = (state: string) => `[...document.querySelectorAll(".timeline .step:not(.fold)")].find(s => s.querySelector(".step-state")?.textContent === "${state}")?.querySelector("button")`;
    await b.eval(`location.hash = "#/thread/${mdThread}"; true`);
    await waitFor(`${tmd}?.querySelector(".md-thread-focus")`, 10000);
    await sleep(500);
    const threadOpened = await threadMd();
    // the switch here is covered by a fading copy too, gone soon after
    const threadFade = await b.eval(`new Promise(done => {
      document.querySelector(".code-label .md-toggle").click();
      const at = !!document.querySelector(".view-fade");
      setTimeout(() => done({ at, later: !!document.querySelector(".view-fade") }), 500);
    })`);
    await waitFor(`!${tmd} && document.querySelector(".code-area diffs-container")`, 8000);
    const codeThere = { ...(await threadMd()), fade: threadFade };
    await b.eval(`document.querySelector(".code-label .md-toggle").click(); true`);
    await waitFor(`${tmd}?.querySelector(".md-thread-focus")`, 8000);
    await b.eval(`${stepButton("written")}.click(); true`);
    await waitFor(`${tmd}?.querySelector(".md-thread-focus") && !${tmd}.classList.contains("md-split")`, 8000);
    await sleep(300);
    const written = await threadMd();
    await b.eval(`${stepButton("changed")}.click(); true`);
    await waitFor(`${tmd}?.querySelector(".md-thread-focus del")`, 8000);
    await sleep(500);
    const changed = await threadMd();
    await b.screenshot(join(OUT, "shots", "ui-check-thread-markdown.png"));
    check(
      "a Markdown thread keeps its marker on replaced original text, shows the replacement's changed words separately, and preserves rendering over a toggle or timeline step",
      threadOpened.rendered && (threadOpened.toggle?.includes("code") ?? false) && threadOpened.marker && threadOpened.focus.some((f: string) => f.endsWith("Paragraph 3")) &&
        !codeThere.rendered && codeThere.code && (codeThere.toggle?.includes("rendered") ?? false) && threadFade.at && !threadFade.later &&
        written.rendered && written.folds > 0 && written.words.length === 0 && JSON.stringify(written.focus) === JSON.stringify(["new:Paragraph 3"]) &&
        changed.rendered && changed.split === true && JSON.stringify(changed.focus) === JSON.stringify(["old:Paragraph 3"]) &&
        JSON.stringify(changed.words) === JSON.stringify(["del:1"]) && JSON.stringify(changed.replacementWords) === JSON.stringify(["2"]),
      { threadOpened, codeThere, written, changed },
    );

    // rendered Markdown on a thread page takes comments like the Changes page
    const p3 = await rect(`.code-area .md-view .md-cell[data-side="new"] [data-start="11"]`);
    if (p3) await pointer([{ type: "pointerMove", x: p3.x + 5, y: p3.y }, { type: "pointerMove", x: p3.x, y: p3.y }, { type: "pointerDown", button: 0 }, { type: "pointerUp", button: 0 }]);
    await sleep(300);
    const mdCursorHere = await b.eval(`[...document.querySelectorAll(".code-area.code-focus .md-view .md-cursor")].map(e => e.closest(".md-cell").dataset.side + ":" + e.textContent.trim().slice(0, 11))`);
    await keys("i");
    const mdBox = (await waitFor(`document.querySelector(".code-area .md-view .new-thread .note")?.textContent ?? null`, 3000)) as string | null;
    await keys("m", "d");
    await chord([KEY.Control], "s");
    const mdSaved = (await waitFor(`/^draft #\\d+ saved on docs\\/long\\.md:/.test(document.querySelector(".toast")?.textContent ?? "") ? document.querySelector(".toast").textContent : null`, 5000)) as string | null;
    check(
      "rendered Markdown on a thread page takes comments like the Changes page: a click puts the cursor on a block, i opens the box under it, Ctrl+S saves a draft thread on its lines",
      mdCursorHere.includes("new:Paragraph 3") && !!mdBox?.startsWith("New thread on docs/long.md (v") && !!mdBox?.includes("Quote in reply") && !!mdSaved,
      { mdCursorHere, mdBox, mdSaved },
    );
    await keys(KEY.Escape);

    // A long Markdown file with two small changes far apart. Rendered, it shows the changes with the lines around them
    // and folds the rest; the bars open it a piece at a time, and what one view opens the other shows too.
    const rd = `document.querySelector('.md-view[data-file="docs/readme.md"]')`;
    const readmeItem = `[...document.querySelectorAll(".codeview-host diffs-container")].find(c => c.shadowRoot?.querySelector("[data-title]")?.textContent === "docs/readme.md")`;
    const toFile = async (name: string) => {
      await b.eval(`[...document.querySelectorAll(".side-tabs button")].find(x => x.textContent.startsWith("Files")).click(); true`);
      await sleep(150);
      await b.eval(`[...document.querySelectorAll(".file-row")].find(r => r.querySelector(".file-name")?.textContent === ${JSON.stringify(name)}).querySelector(".file-link").click(); true`);
    };
    const readmeBars = () => b.eval(`[...(${rd}?.querySelectorAll(".md-fold .md-fold-text") ?? [])].map(e => e.textContent)`) as Promise<string[]>;
    const codeLines = () => b.eval(`(() => { const c = ${readmeItem}; return c ? [...new Set([...c.shadowRoot.querySelectorAll("code[data-additions] > [data-content] > [data-line], code[data-unified] > [data-content] > [data-line]")].map(e => +e.getAttribute("data-line")))] : null; })()`) as Promise<number[] | null>;
    const readmeToggle = async (to: "code" | "rendered") => {
      await b.eval(`${toggleOf("docs/readme.md")}.click(); true`);
      await waitFor(to === "code" ? `!${rd} && (${readmeItem})?.shadowRoot?.querySelector("[data-line]")` : `${rd}?.querySelector("[data-stop]")`, 8000);
      await sleep(700);
    };
    await b.eval(`location.hash = "#/compare/${longV - 1}..${longV}"; true`);
    await sleep(800);
    await toFile("readme.md");
    await waitFor(`${rd}?.querySelector("[data-stop]")`, 10000);
    await sleep(1000);
    const foldedAtFirst = { bars: await readmeBars(), blocks: await b.eval(`[...${rd}.querySelectorAll('.md-cell[data-side="new"] > [data-start]')].map(e => +e.dataset.start)`) };
    // full file on its header: the whole file in both views; off again, both fold back
    const wholeOf = `[...document.querySelectorAll(".md-whole")].find(t => t.closest("diffs-container")?.shadowRoot?.querySelector("[data-title]")?.textContent === "docs/readme.md")`;
    const separators = `(${readmeItem})?.shadowRoot?.querySelectorAll("[data-unmodified-lines]").length`;
    await b.eval(`${wholeOf}.click(); true`);
    await sleep(800);
    const wholeRendered = { bars: (await readmeBars()).length, on: await b.eval(`${wholeOf}.classList.contains("on")`) };
    await readmeToggle("code");
    const wholeCode = await b.eval(separators);
    await b.eval(`${wholeOf}.click(); true`);
    const partCode = await waitFor(`${separators} || null`, 4000);
    await readmeToggle("rendered");
    const beforeBelow = await readmeBars();
    await b.eval(`[...${rd}.querySelectorAll(".md-fold button")].find(x => x.dataset.act === "below").click(); true`);
    await sleep(700);
    const afterBelow = await readmeBars();
    await readmeToggle("code");
    const codeAfterBelow = await codeLines();
    await b.screenshot(join(OUT, "shots", "ui-check-readme-code.png"));
    // a "show more" of the code: the rendered view shows those lines too
    await b.eval(`(${readmeItem}).shadowRoot.querySelector("[data-expand-up]").click(); true`);
    await sleep(900);
    const codeAfterExpand = await codeLines();
    await readmeToggle("rendered");
    const afterCodeExpand = await readmeBars();
    await b.eval(`[...${rd}.querySelectorAll(".md-fold button")].find(x => x.dataset.act === "above").click(); true`);
    await sleep(700);
    const afterAbove = await readmeBars();
    await b.screenshot(join(OUT, "shots", "ui-check-readme-folds.png"));
    const foldedN = (bars: string[]) => (bars.length === 1 ? Number(/(\d+) lines folded/.exec(bars[0]!)?.[1]) : NaN);
    check(
      "a long Markdown file shows its changes rendered with the lines around them and folds the rest; full file shows all of it in both views; show below and show above open it a piece at a time, and what one view opens the other shows too",
      foldedN(foldedAtFirst.bars) === 257 && JSON.stringify(foldedAtFirst.blocks) === JSON.stringify([1, 3, 5, 265, 267]) &&
        wholeRendered.bars === 0 && wholeRendered.on && wholeCode === 0 && (partCode ?? 0) > 0 && foldedN(beforeBelow) < 257 &&
        foldedN(afterBelow) < foldedN(beforeBelow) && foldedN(afterBelow) >= foldedN(beforeBelow) - 30 && !!codeAfterBelow && [243, 250, 264].every((l) => codeAfterBelow.includes(l)) &&
        !!codeAfterExpand && codeAfterExpand.includes(20) && foldedN(afterCodeExpand) < foldedN(afterBelow) && foldedN(afterAbove) < foldedN(afterCodeExpand),
      { foldedAtFirst, wholeRendered, wholeCode, partCode, beforeBelow, afterBelow, codeAfterBelow: codeAfterBelow?.join(" "), codeAfterExpand: codeAfterExpand?.join(" "), afterCodeExpand, afterAbove },
    );

    // reading in the middle of what was folded, the switch keeps that text where it was, both ways, and every time
    await b.eval(`[...${rd}.querySelectorAll(".md-fold button")].find(x => x.dataset.act === "all").click(); true`);
    await sleep(800);
    const shownAll = await readmeBars();
    const middle = {} as Record<string, unknown>;
    let middleHeld = shownAll.length === 0;
    for (const [name, text, frac] of [
      ["a paragraph", "Text of section 30,", 0],
      ["a list item", "item 5 of the list in section 20", 0.2],
      ["a table row", "key4", 0.3],
    ] as const) {
      await b.eval(`(() => { const e = [...${rd}.querySelectorAll('.md-cell[data-side="new"] [data-stop]')].reverse().find(x => x.textContent.trim().startsWith(${JSON.stringify(text)})); const r = e.getBoundingClientRect(); __h().scrollTop += r.top - __band() + ${frac} * r.height; return true; })()`);
      await sleep(600);
      const rounds = [];
      for (let round = 0; round < 2; round++) {
        const a = await b.eval(`__rtop("docs/readme.md")`);
        await readmeToggle("code");
        const toCode = await b.eval(`(() => { const c = ${readmeItem}; const r = [...c.shadowRoot.querySelectorAll("code[data-${a.side}] > [data-content] > [data-line]")].find(x => +x.getAttribute("data-line") === ${a.line}); return r ? Math.round(r.getBoundingClientRect().top - __h().getBoundingClientRect().top - ${a.y}) : null; })()`);
        const c = await b.eval(`__ctop("docs/readme.md")`);
        await readmeToggle("rendered");
        const toRendered = await b.eval(`(() => { const y = __share("docs/readme.md", "${c.side}", ${c.line}); return y === null ? null : Math.round(y - ${c.y}); })()`);
        rounds.push({ line: a.line, toCode, toRendered, bars: (await readmeBars()).length });
        middleHeld &&= toCode !== null && Math.abs(toCode) <= 4 && toRendered !== null && Math.abs(toRendered) <= 4;
      }
      middle[name] = rounds;
      console.log(`drift docs/readme.md, ${name}: ${JSON.stringify(rounds)}`);
    }
    check(
      "reading what was folded between two changes far apart, switching rendered and code keeps the text where it was, both ways and again (nothing folds back)",
      middleHeld,
      middle,
    );

    // a fold bar counts what the code's bar over the same lines counts, blank lines too; full file fades over in both views
    const fmd = `document.querySelector('.md-view[data-file="docs/folds.md"]')`;
    const foldsItem = `[...document.querySelectorAll(".codeview-host diffs-container")].find(c => c.shadowRoot?.querySelector("[data-title]")?.textContent === "docs/folds.md")`;
    const wholeFolds = `[...document.querySelectorAll(".md-whole")].find(t => t.closest("diffs-container")?.shadowRoot?.querySelector("[data-title]")?.textContent === "docs/folds.md")`;
    const fadeOf = (act: string) => b.eval(`new Promise(done => { ${act}; const at = !!document.querySelector(".view-fade"); setTimeout(() => done({ at, later: !!document.querySelector(".view-fade") }), 1200); })`) as Promise<{ at: boolean; later: boolean }>;
    await toFile("folds.md");
    await waitFor(`${fmd}?.querySelector("[data-stop]")`, 10000);
    await sleep(800);
    const foldsRendered = await b.eval(`[...new Set([...${fmd}.querySelectorAll(".md-fold .md-fold-text")].map(e => Number(/(\\d+) lines? folded/.exec(e.textContent)?.[1])))]`);
    await b.screenshot(join(OUT, "shots", "ui-check-markdown-fold-count.png"));
    const wholeFades = [await fadeOf(`${wholeFolds}.click()`), await fadeOf(`${wholeFolds}.click()`)];
    await b.eval(`${toggleOf("docs/folds.md")}.click(); true`);
    await waitFor(`!${fmd} && (${foldsItem})?.shadowRoot?.querySelector("[data-unmodified-lines]")`, 8000);
    await sleep(600);
    const foldsCode = await b.eval(`[...new Set([...(${foldsItem}).shadowRoot.querySelectorAll("[data-unmodified-lines]")].map(e => Number(/(\\d+) unmodified/.exec(e.textContent)?.[1])))]`);
    wholeFades.push(await fadeOf(`${wholeFolds}.click()`), await fadeOf(`${wholeFolds}.click()`));
    await b.eval(`${toggleOf("docs/folds.md")}.click(); true`);
    await waitFor(`${fmd}?.querySelector("[data-stop]")`, 8000);
    await sleep(600);
    const foldsAgain = await b.eval(`[...new Set([...${fmd}.querySelectorAll(".md-fold .md-fold-text")].map(e => Number(/(\\d+) lines? folded/.exec(e.textContent)?.[1])))]`);
    // the diff leaves out lines 5-84; the switch to code opened a screen of lines around the text read, in both views
    check(
      "a rendered fold bar counts the lines the code's bar over them counts, the blank lines around its blocks too",
      JSON.stringify(foldsRendered) === JSON.stringify([80]) && foldsCode.length > 0 && JSON.stringify(foldsAgain) === JSON.stringify(foldsCode),
      { foldsRendered, foldsCode, foldsAgain },
    );
    check("full file on and off, rendered and as code, fades the old view out over the new one, and the copy is gone soon after", wholeFades.every((f) => f.at && !f.later), wholeFades);

    // on a thread's page the same bars, and what they open shows in the thread's code too
    const readmeThread = JSON.parse(run(repo, ["bun", CLI, "comment", "add", "--file", "docs/readme.md", "--range", "3-3", "--at", String(longV - 1), "--body", "is the intro right?", "--as", "reviewer", "--json"])).id as number;
    await b.eval(`location.hash = "#/thread/${readmeThread}"; true`);
    await waitFor(`document.querySelector(".code-area .md-view .md-thread-focus")`, 10000);
    await sleep(600);
    const threadBars = () => b.eval(`[...document.querySelectorAll(".code-area .md-fold")].map(e => e.querySelector(".md-fold-text").textContent + ":" + [...e.querySelectorAll("button")].map(x => x.dataset.act).join("/"))`) as Promise<string[]>;
    const threadCodeLines = () => b.eval(`(() => { const c = document.querySelector(".code-area diffs-container"); return c ? [...new Set([...c.shadowRoot.querySelectorAll("[data-content] > [data-line]")].map(e => +e.getAttribute("data-line")))].sort((a, b) => a - b) : null; })()`) as Promise<number[] | null>;
    const onPage = await threadBars();
    await b.eval(`[...document.querySelectorAll(".code-area .md-fold button")].find(x => x.dataset.act === "above").click(); true`);
    await sleep(700);
    const openedThere = await threadBars();
    await b.eval(`document.querySelector(".code-label .md-toggle").click(); true`);
    await waitFor(`!document.querySelector(".code-area .md-view") && document.querySelector(".code-area diffs-container")?.shadowRoot?.querySelector("[data-line]")`, 8000);
    await sleep(600);
    const threadCode = await threadCodeLines();
    await b.eval(`document.querySelector(".code-label .md-toggle").click(); true`);
    await waitFor(`document.querySelector(".code-area .md-view [data-stop]")`, 8000);
    check(
      "a thread's page folds its rendered file the same way, with the same bars; what they open shows in the thread's code",
      onPage.length === 1 && onPage[0]!.includes("above/below/all") && openedThere.length === 1 && foldedN(openedThere.map((x) => x.split(":")[0]!)) < foldedN(onPage.map((x) => x.split(":")[0]!)) &&
        !!threadCode && threadCode.includes(20) && threadCode.includes(1),
      { onPage, openedThere, threadCode: threadCode?.join(" ") },
    );

    // a link to lines in the folded middle of a rendered file, opened in a new tab: the lines open, their blocks are marked
    const homeTab = b.context;
    const linkTab = await b.send("browsingContext.create", { type: "tab" });
    b.context = linkTab.context;
    // Read the link in the foreground: a hidden tab can defer the virtualizer's first layout.
    await b.send("browsingContext.activate", { context: linkTab.context });
    await b.viewport(1400, 900);
    await b.navigate(`${url.split("#")[0]}#/compare/${longV - 1}..${longV}?file=docs%2Freadme.md&line=130-132`);
    const linkedBlocks = `[...(${rd}?.querySelectorAll(".md-linked") ?? [])].map(e => e.closest(".md-cell").dataset.side + ":" + e.dataset.start).sort()`;
    await waitFor(`${linkedBlocks}.length > 0`, 15000);
    await sleep(1500);
    const mdLink = await b.eval(`({ visibility: document.visibilityState, linked: ${linkedBlocks}, cursor: [...(${rd}?.querySelectorAll(".md-cursor") ?? [])].map(e => e.dataset.start), top: Math.round((${rd}?.querySelector(".md-linked")?.getBoundingClientRect().top ?? NaN) - document.querySelector(".codeview-host").getBoundingClientRect().top), text: ${rd}?.querySelector('.md-linked[data-start="132"]')?.textContent.slice(0, 26) ?? null, bars: ${rd}?.querySelectorAll(".md-fold").length ?? -1 })`);
    await b.screenshot(join(OUT, "shots", "ui-check-markdown-link.png"));
    await keys("j");
    await sleep(200);
    const mdInside = await b.eval(`${linkedBlocks}.length`);
    await keys("j");
    await sleep(200);
    const mdLeft = await b.eval(`${linkedBlocks}.length`);
    await b.send("browsingContext.close", { context: linkTab.context });
    b.context = homeTab;
    await b.send("browsingContext.activate", { context: homeTab }).catch(() => null);
    check(
      "a link to lines a rendered Markdown file folds, in a new tab: the lines open, the blocks that hold them are highlighted near the top with the cursor on the first; the highlight goes once the cursor leaves them",
      JSON.stringify(mdLink.linked) === JSON.stringify(["new:130", "new:132", "old:130", "old:132"]) && JSON.stringify(mdLink.cursor) === JSON.stringify(["130", "130"]) && mdLink.top > 20 && mdLink.top < 200 &&
        mdLink.text === "Text of section 30, the sa" && mdLink.bars === 2 && mdInside === 4 && mdLeft === 0,
      { mdLink, mdInside, mdLeft },
    );

    const blameKt = (fixed: boolean) => Array.from({ length: 10 }, (_, i) => (i === 4 ? (fixed ? "val pause = 0" : "val pause = sleep(1000)") : `val b${i + 1} = ${i + 1}`)).join("\n") + "\n";
    const blameMd = (fixed: boolean) => ["# Blame", "", "First paragraph.", "", fixed ? "Second paragraph, rewritten after the review." : "Second paragraph.", ""].join("\n");
    writeFileSync(join(repo, "src/Blame.kt"), blameKt(false));
    writeFileSync(join(repo, "docs/blame.md"), blameMd(false));
    run(repo, ["git", "add", "-A"]);
    const blameA = JSON.parse(run(repo, ["bun", CLI, "version", "create", "--label", "blame: first take", "--json"])).version.number as number;
    const sleepThread = JSON.parse(run(repo, ["bun", CLI, "comment", "add", "--file", "src/Blame.kt", "--range", "5-5", "--at", String(blameA), "--body", "Why sleep here?", "--as", "reviewer", "--json"])).id as number;
    writeFileSync(join(repo, "src/Blame.kt"), blameKt(true));
    writeFileSync(join(repo, "docs/blame.md"), blameMd(true));
    run(repo, ["bun", CLI, "reply", String(sleepThread), "--intent", "fixed", "--body", "No sleep: the retry waits on its own (src/Blame.kt:5).", "--json"]);
    run(repo, ["git", "add", "-A"]);
    const blameB = JSON.parse(run(repo, ["bun", CLI, "version", "create", "--label", "blame: no sleep", "--json"])).version.number as number;
    const blameRange = `#/compare/${blameA}..${blameB}`;
    const popExpr = `(() => { const p = document.querySelector(".blame-pop"); return p && p.querySelector("li") ? { head: p.querySelector(".blame-head").textContent, rows: [...p.querySelectorAll("li")].map(l => l.textContent), links: [...p.querySelectorAll("a")].map(a => a.getAttribute("href")), on: p.querySelector("a.on")?.getAttribute("href") ?? null, top: Math.round(p.getBoundingClientRect().top) } : null; })()`;
    const blameItem = `[...document.querySelectorAll(".codeview-host diffs-container")].find(c => c.shadowRoot.querySelector("[data-title]")?.textContent === "src/Blame.kt")`;
    const openKt = async () => {
      await b.eval(`location.hash = "${blameRange}?file=src%2FBlame.kt&line=5"; true`);
      await waitFor(`[...(${blameItem}?.shadowRoot.querySelectorAll('code[data-additions] [data-content] > [data-stet-mark~="cursor"]') ?? [])].map(r => r.getAttribute("data-line")).join() === "5"`, 10000);
      await sleep(400);
      await keys(" ", "g", "b");
      return waitFor(popExpr, 5000);
    };
    const onKt = await openKt();
    const line5 = await b.eval(`Math.round([...${blameItem}.shadowRoot.querySelectorAll('code[data-additions] [data-content] > [data-line="5"]')].pop().getBoundingClientRect().bottom)`);
    await b.screenshot(join(OUT, "shots", "ui-check-blame.png"));
    await click(".blame-pop a.blame-thread");
    const toThread = await waitFor(`location.hash === "#/thread/${sleepThread}" && document.querySelector(".thread-code .code-label") ? location.hash : null`, 5000);
    await sleep(600);
    await keys(" ", "g", "b");
    const onThreadPop = await waitFor(popExpr, 5000);
    await keys(KEY.Escape);
    const threadClosed = await waitFor(`!document.querySelector(".blame-pop")`, 2000);
    await openKt();
    await click(".blame-pop a.blame-ver");
    const toVersion = await waitFor(`location.hash.startsWith("#/compare/${blameB - 1}..${blameB}?file=src%2FBlame.kt&line=5") ? location.hash : null`, 5000);
    await openKt();
    await keys(KEY.Escape);
    const closedByEsc = await waitFor(`!document.querySelector(".blame-pop")`, 2000);
    await openKt();
    await keys("G");
    const closedByMove = await waitFor(`!document.querySelector(".blame-pop")`, 2000);
    check(
      "Space g b on a fixed line opens a popover under it: the version that brought it and the thread its fix answered; the thread link opens the thread, where Space g b blames its lines too; the version link opens what changed in it on those lines; Esc or moving the cursor closes it",
      !!onKt && onKt.head === `src/Blame.kt:5 at v${blameB}` && new RegExp(`^5v${blameB} · round \\d+ · fixed #${sleepThread} “Why sleep here\\?”$`).test(onKt.rows[0]) && onKt.on === `#/thread/${sleepThread}` &&
        onKt.top >= line5 && onKt.top - line5 < 40 && !!toThread && !!onThreadPop && onThreadPop.rows[0] === onKt.rows[0] && !!threadClosed && !!toVersion && !!closedByEsc && !!closedByMove,
      { onKt, line5, toThread, onThreadPop, threadClosed, toVersion, closedByEsc, closedByMove },
    );

    const blameMdView = `document.querySelector('.md-view[data-file="docs/blame.md"]')`;
    await b.eval(`location.hash = "${blameRange}?file=docs%2Fblame.md&line=5"; true`);
    await waitFor(`${blameMdView}?.querySelector('.md-cursor[data-start="5"]')`, 10000);
    await sleep(1200);
    await keys(" ", "g", "b");
    const onMd = await waitFor(popExpr, 5000);
    await keys(KEY.Escape);
    check(
      "in rendered Markdown, Space g b blames the source lines of the block under the cursor",
      !!onMd && onMd.head === `docs/blame.md:5 at v${blameB}` && new RegExp(`^5v${blameB} · round \\d+$`).test(onMd.rows[0]),
      onMd,
    );

    const restoreOld = `(() => { const all = [...(${blameItem}?.shadowRoot.querySelectorAll("[data-column-number='5']") ?? [])]; return all.find(e => e.closest("[data-deletions]")) ?? all[0] ?? null; })()`;
    await b.eval(`location.hash = "${blameRange}?file=src%2FBlame.kt"; true`);
    await waitFor(restoreOld, 10000);
    await sleep(600);
    const o5 = (await b.eval(`(() => { const r = ${restoreOld}.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`)) as { x: number; y: number };
    await pointer([{ type: "pointerMove", x: o5.x, y: o5.y }, { type: "pointerDown", button: 0 }, { type: "pointerUp", button: 0 }]);
    const restoreOffer = await waitFor(`document.querySelector(".codeview-host .new-thread .restore-lines")?.textContent ?? null`, 3000);
    await b.eval(`(() => { const ta = document.querySelector(".codeview-host .new-thread textarea"); ta.value = "keep the pause"; ta.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
    await click(".codeview-host .new-thread .restore-lines");
    const restoreToast = (await waitFor(`/^restore draft saved in #\\d+/.test(document.querySelector(".toast")?.textContent ?? "") ? document.querySelector(".toast").textContent : null`, 5000)) as string | null;
    const restoreThread = Number(/#(\d+)/.exec(restoreToast ?? "")?.[1] ?? 0);
    const restoreCard = await waitFor(`[...document.querySelectorAll(".codeview-host .thread-mini")].some(x => x.dataset.thread === "${restoreThread}")`, 5000);
    await b.eval(`document.activeElement?.blur(); location.hash = "#/drafts"; true`);
    const restoreDraft = await waitFor(`(() => { const d = [...document.querySelectorAll(".drafts .draft")].find(x => x.querySelector(".restore")); return d ? { body: d.querySelector(".body")?.textContent, label: d.querySelector(".restore-label").textContent, code: d.querySelector(".restore-code").textContent } : null; })()`, 5000);
    const oldLine = "val pause = sleep(1000)\n";
    check(
      "lines picked on the old side of a compare of two versions offer Restore as in that version; it saves a draft on the lines now in their place, with what was typed and the old text, shown on the drafts page",
      restoreOffer === `↺ Restore as in v${blameA}` && restoreThread > 0 && !!restoreCard &&
        JSON.stringify(restoreDraft) === JSON.stringify({ body: "keep the pause", label: `Restore as in v${blameA} · line 5`, code: oldLine }),
      { restoreOffer, restoreToast, restoreCard, restoreDraft },
    );

    await b.eval(`location.hash = "#/thread/${sleepThread}"; true`);
    await waitFor(`location.hash === "#/thread/${sleepThread}" && document.querySelector(".code-area .code-label")`, 5000);
    await sleep(400);
    await click(".code-tabs .seg button:nth-child(2)");
    const thenOffer = await waitFor(`document.querySelector(".code-area .code-label .restore-lines")?.textContent ?? null`, 5000);
    await click(".code-area .code-label .restore-lines");
    const thenDraft = await waitFor(`(() => { const r = [...document.querySelectorAll(".thread-msgs .comment.is-draft .restore")].pop(); return r ? { label: r.querySelector(".restore-label").textContent, code: r.querySelector(".restore-code").textContent } : null; })()`, 5000);
    await b.screenshot(join(OUT, "shots", "ui-check-restore.png"));
    await b.eval(`document.activeElement?.blur(); location.hash = "#/drafts"; true`);
    await waitFor(`document.querySelector(".drafts .submit-actions")`, 3000);
    await sleep(300);
    await keys("S");
    const restoreSent = await waitFor(`location.hash !== "#/drafts" && !document.querySelector(".draft-bar")`, 5000);
    const asAgent = [restoreThread, sleepThread].map((id) =>
      (JSON.parse(run(repo, ["bun", CLI, "thread", "show", String(id), "--json"])).comments as { draft: boolean; body: string; restore?: { version: number; text: string } }[])
        .filter((c) => c.restore)
        .map((c) => [c.draft, c.body, c.restore!.version, c.restore!.text]),
    );
    check(
      "a thread's Then view of an older version offers Restore for the thread's lines, a draft in that thread; submitting the review sends both requests to the agent",
      thenOffer === `↺ Restore as in v${blameA}` && JSON.stringify(thenDraft) === JSON.stringify({ label: `Restore as in v${blameA} · line 5`, code: oldLine }) && !!restoreSent &&
        JSON.stringify(asAgent) === JSON.stringify([[[false, "keep the pause", blameA, oldLine.trimEnd()]], [[false, "", blameA, oldLine.trimEnd()]]]),
      { thenOffer, thenDraft, restoreSent, asAgent },
    );

    const guideKt = Array.from({ length: 80 }, (_, i) => (i === 9 ? "val g10 = TEN" : i === 10 ? "val g11 = ELEVEN" : `val g${i + 1} = ${i + 1}`)).join("\n") + "\n";
    writeFileSync(join(repo, "src/Guide.kt"), guideKt);
    writeFileSync(join(repo, "src/GuideUtil.kt"), "fun util() = 1\nfun util2() = 2\n");
    writeFileSync(join(repo, "src/GuideOther.kt"), "val other = 1\n");
    run(repo, ["git", "add", "-A"]);
    const guideMd = join(runDir, "guide.md");
    writeFileSync(guideMd, "# Guide check\n\n1. The cache keeps its size.\n   src/Guide.kt:10-12\n2. A helper for it, as #1 asked.\n   src/GuideUtil.kt\n");
    const guideV = JSON.parse(run(repo, ["bun", CLI, "version", "create", "--label", "guide", "--guide", guideMd, "--json"])).version.number as number;
    const guideThread = JSON.parse(run(repo, ["bun", CLI, "comment", "add", "--file", "src/Guide.kt", "--range", "11-11", "--at", String(guideV), "--body", "why eleven?", "--as", "reviewer", "--json"])).id as number;
    await b.eval(`location.hash = "#/compare/${blameB}..${guideV}"; true`);
    await waitFor(`document.querySelector(".guide-tabs") && [...document.querySelectorAll(".codeview-host diffs-container")].some(c => c.shadowRoot.querySelector("[data-title]")?.textContent === "src/Guide.kt")`, 10000);
    await sleep(800);
    await keys("j", "j", "j", "j", "j");
    await b.eval(`document.querySelector(".codeview-host").scrollTop = 240; true`);
    await sleep(600);
    const diffState = `(() => { const h = document.querySelector(".codeview-host"); const at = [...document.querySelectorAll(".codeview-host diffs-container")].flatMap(c => [...c.shadowRoot.querySelectorAll('[data-content] > [data-stet-mark~="cursor"]')].map(r => c.shadowRoot.querySelector("[data-title]")?.textContent + ":" + r.getAttribute("data-line"))); return JSON.stringify({ top: h.scrollTop, cursor: at, hash: location.hash }); })()`;
    const diffBefore = await b.eval(diffState);
    await keys(" ", "u", "g");
    await waitFor(`document.querySelectorAll(".guide .guide-ref diffs-container").length === 2 && document.querySelector(".guide .guide-ref .thread-mini")`, 10000);
    await sleep(600);
    const guideShown = await b.eval(`(() => { const g = document.querySelector(".guide"); return { title: g.querySelector(".guide-title")?.textContent, steps: [...g.querySelectorAll(".guide-step")].map(s => s.querySelector(".md").textContent.trim()), lines: [...g.querySelectorAll(".guide-ref diffs-container")].map(c => [...c.shadowRoot.querySelectorAll("code[data-additions] [data-column-number]")].map(e => +e.getAttribute("data-column-number")).join()), cards: [...g.querySelectorAll(".guide-ref .thread-mini")].map(m => +m.getAttribute("data-thread")), links: [...g.querySelectorAll("a.guide-thread")].map(a => a.getAttribute("href")), rest: [...g.querySelectorAll(".guide-rest li")].map(l => l.textContent) }; })()`);
    await b.screenshot(join(OUT, "shots", "ui-check-guide.png"));
    check(
      "a version with a guide gets a Guide tab (Space u g): the title, each step's text over only its lines with three around them and the threads on them, and the files no step names",
      guideShown.title === "Guide check" && guideShown.steps[1] === "A helper for it, as #1 asked." && guideShown.lines.join("|") === "7,8,9,10,11,12,13,14,15|1,2" &&
        JSON.stringify(guideShown.cards) === JSON.stringify([guideThread]) && JSON.stringify(guideShown.links) === JSON.stringify(["#/thread/1"]) &&
        JSON.stringify(guideShown.rest) === JSON.stringify(["A src/GuideOther.kt +1 −0"]),
      guideShown,
    );
    await keys("j", "j", "}");
    await b.eval(`document.querySelector(".guide .guide-ref diffs-container").shadowRoot.querySelector("[data-expand-up], [data-expand-both], [data-expand-down]")?.click(); true`);
    const moreLines = await waitFor(`(() => { const n = document.querySelector(".guide .guide-ref diffs-container").shadowRoot.querySelectorAll("code[data-additions] [data-column-number]").length; return n > 9 ? n : null; })()`, 3000);
    await keys(KEY.Escape);
    await waitFor(`!document.querySelector(".guide")`, 2000);
    await sleep(400);
    const diffAfter = await b.eval(diffState);
    check("a bar above a step's lines shows more of them; Esc goes back to the diff, which kept its scroll, cursor and address", !!moreLines && diffAfter === diffBefore, { moreLines, diffBefore, diffAfter });
    await keys(" ", "u", "g");
    await waitFor(`document.querySelectorAll(".guide .guide-ref diffs-container").length === 2 && !document.querySelector(".view-fade")`, 5000);
    await click(".guide .guide-step[data-step='1'] a.guide-open");
    const landed = await waitFor(`(() => { const c = [...document.querySelectorAll(".codeview-host diffs-container")].find(x => x.shadowRoot.querySelector("[data-title]")?.textContent === "src/Guide.kt"); const rows = (tag) => [...(c?.shadowRoot.querySelectorAll('code[data-additions] [data-content] > [data-stet-mark~="' + tag + '"]') ?? [])].map(r => r.getAttribute("data-line")).join(); return !document.querySelector(".guide") && rows("cursor") === "10" ? { hash: location.hash, linked: rows("linked") } : null; })()`, 5000);
    check(
      "open in Diff goes to exactly the step's lines in the normal diff",
      landed?.hash === `#/compare/${blameB}..${guideV}?file=src%2FGuide.kt&line=10-12` && landed.linked === "10,11,12",
      landed,
    );

    await keys(" ", "u", "g");
    await waitFor(`document.querySelectorAll(".guide .guide-ref diffs-container").length === 2`, 5000);
    await sleep(400);
    await click(".guide .guide-ref[data-key='2.0'] .guide-fold");
    const foldedRef = await waitFor(`(() => { const r = document.querySelector(".guide .guide-ref[data-key='2.0']"); return r?.classList.contains("folded") ? { bar: r.querySelector(".guide-unfold")?.textContent, chev: r.querySelector(".guide-fold .chev")?.textContent, stat: r.querySelector(".guide-ref-head .stat")?.textContent, code: !!r.querySelector("diffs-container"), text: document.querySelector(".guide-step[data-step='2'] .md")?.textContent.trim() } : null; })()`, 3000);
    await click(".guide .guide-ref[data-key='2.0'] .guide-unfold");
    const refUnfolded = await waitFor(`!document.querySelector(".guide .guide-ref[data-key='2.0']").classList.contains("folded") && !!document.querySelector(".guide .guide-ref[data-key='2.0'] diffs-container")`, 3000);
    await keys("}", "}", "z", "a");
    const foldedByKey = await waitFor(`document.querySelector(".guide .guide-ref[data-key='2.0']").classList.contains("folded")`, 3000);
    await keys("z", "a");
    await waitFor(`!document.querySelector(".guide .guide-ref[data-key='2.0']").classList.contains("folded")`, 3000);
    check(
      "a click on a step's file folds its diff to its head (path, + and −) and a bar, the step's text staying; the bar and z a open it again",
      foldedRef?.bar === "▸ show 2 lines" && foldedRef.chev === "▸" && foldedRef.stat === "+2 −0" && !foldedRef.code && foldedRef.text === "A helper for it, as #1 asked." && !!refUnfolded && !!foldedByKey,
      { foldedRef, refUnfolded, foldedByKey },
    );

    await b.eval(`[...document.querySelectorAll(".side-tabs button")].find(x => x.textContent.startsWith("Files")).click(); true`);
    const activeFile = `[...document.querySelectorAll(".file-row.active .file-name")].map(x => x.textContent).join()`;
    await keys("{");
    const filesAt1 = await waitFor(`${activeFile} === "Guide.kt" ? ${activeFile} : null`, 3000);
    await keys("}");
    const filesAt2 = await waitFor(`${activeFile} === "GuideUtil.kt" ? ${activeFile} : null`, 3000);
    await b.eval(`document.querySelector(".guide .guide-step[data-step='1'] .guide-step-text .md").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); true`);
    const filesClicked = await waitFor(`${activeFile} === "Guide.kt" ? ${activeFile} : null`, 3000);
    check("in the Guide tab the Files panel marks the file of the step gone to with } { or a click", !!filesAt1 && !!filesAt2 && !!filesClicked, { filesAt1, filesAt2, filesClicked });

    const guideCell = (n: number) => b.eval(`(() => { const c = document.querySelector(".guide .guide-ref[data-key='1.0'] diffs-container"); const el = [...c.shadowRoot.querySelectorAll("code[data-additions] [data-column-number='${n}']")].pop(); const r = el.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`) as Promise<{ x: number; y: number }>;
    await b.eval(`document.querySelector(".guide .guide-ref[data-key='1.0']").scrollIntoView({ block: "start" }); true`);
    await sleep(300);
    const g10 = await guideCell(10);
    const g11 = await guideCell(11);
    const guideLayout = () => b.eval(`({ head: Math.round(document.querySelector(".guide-head").getBoundingClientRect().height), framed: document.querySelector(".guide").classList.contains("code-focus") })`) as Promise<{ head: number; framed: boolean }>;
    const guideBefore = { ...(await guideLayout()), y: g10.y };
    await pointer([{ type: "pointerMove", x: g10.x, y: g10.y }, { type: "pointerDown", button: 0 }]);
    const guideDown = { ...(await guideLayout()), y: (await guideCell(10)).y };
    await pointer([{ type: "pointerMove", x: g11.x, y: g11.y, duration: 100 }, { type: "pointerUp", button: 0 }]);
    check(
      "in the guide the first mousedown in a step's lines puts the keys there without moving them: the head above keeps its height",
      !guideBefore.framed && guideDown.framed && guideDown.head === guideBefore.head && guideDown.y === guideBefore.y,
      { guideBefore, guideDown },
    );
    const guideBox = await waitFor(`(() => { const n = document.querySelector(".guide .guide-ref[data-key='1.0'] .new-thread .note")?.textContent; return n && document.activeElement?.tagName === "TEXTAREA" ? { note: n, framed: document.querySelector(".guide").classList.contains("code-focus"), typing: document.activeElement.tagName } : null; })()`, 3000);
    await keys(..."why ten and eleven?".split(""));
    await chord([KEY.Control], "s");
    const guideCard = await waitFor(`(() => { const m = document.querySelector(".guide .guide-ref[data-key='1.0'] .thread-mini:not([data-thread='${guideThread}'])"); return m && !document.querySelector(".guide .new-thread") ? +m.getAttribute("data-thread") : null; })()`, 5000);
    const guideDraft = (JSON.parse(run(repo, ["bun", CLI, "threads", "list", "--drafts", "--as", "reviewer", "--json"])) as { id: number; path: string; range: { start: number; end: number }; draft: boolean }[]).find((t) => t.id === guideCard);
    check(
      "a drag over the line numbers of a step's lines opens the comment box under them, the guide framed; Ctrl+S saves a draft on those lines, shown as a card in the guide",
      /New thread on src\/Guide\.kt \(v\d+\) · lines 10–11/.test(guideBox?.note ?? "") && guideBox?.framed === true && guideBox.typing === "TEXTAREA" &&
        guideDraft?.path === "src/Guide.kt" && guideDraft.range.start === 10 && guideDraft.range.end === 11 && guideDraft.draft === true,
      { guideBox, guideCard, guideDraft },
    );
    await keys(KEY.Escape);
    const leftCode = await waitFor(`document.querySelector(".guide") && !document.querySelector(".guide.code-focus")`, 2000);
    await keys("i");
    const guideKeyBox = await waitFor(`document.querySelector(".guide .new-thread .note")?.textContent ?? null`, 3000);
    // the box's text first, then the box, the lines and the guide
    for (let n = 0; n < 4; n++) {
      await keys(KEY.Escape);
      await sleep(150);
    }
    const backToDiff = await waitFor(`!document.querySelector(".guide")`, 2000);
    check("Esc leaves the step's lines and the next Esc the guide; i in the guide opens a box on the cursor line", !!leftCode && /New thread on src\/Guide\.kt/.test(guideKeyBox ?? "") && !!backToDiff, { leftCode, guideKeyBox, backToDiff });

    // Every change of the view in one jump fades the old view out over the new one, as the rendered / code switch does:
    // each frame for 1.5 s, the copy's opacity (-1 when there is none) and the time.
    await b.eval(`window.__trace = (ms) => { const rec = window.__rec = { frames: [], done: false }; const t0 = performance.now(); const f = () => { const o = document.querySelector(".view-fade"); rec.frames.push([o ? Math.round(+getComputedStyle(o).opacity * 100) / 100 : -1, Math.round(performance.now() - t0)]); if (performance.now() - t0 < ms) requestAnimationFrame(f); else rec.done = true; }; requestAnimationFrame(f); return true; }; true`);
    // a copy came and dimmed at once, faded out from half its opacity in about 200 ms, and was gone within the longest
    // wait for its view (0.7 s) and the fade of coming; a view at hand (`quick`) does not make it wait that long
    const fadeIn = (rec: [number, number][], quick: boolean) => {
      const on = rec.find((r) => r[0] !== -1)?.[1] ?? null;
      const dim = rec.find((r) => r[0] !== -1 && r[0] <= 0.9)?.[1] ?? null;
      const out = rec.find((r) => r[0] !== -1 && r[0] < 0.45)?.[1] ?? null;
      const gone = rec.find((r, i) => i > 0 && r[0] === -1 && rec[i - 1]![0] !== -1)?.[1] ?? null;
      const ok = on !== null && dim !== null && dim - on <= 120 && out !== null && gone !== null && gone - out >= 100 && gone - out <= 300 && gone - on <= (quick ? 600 : 1100);
      return { ok, on, dim, out, gone };
    };
    const across = async (act: () => Promise<unknown>, there: string, quick = false) => {
      await waitFor(`!document.querySelector(".view-fade")`, 3000);
      await b.eval(`__trace(1500)`);
      await act();
      const reached = !!(await waitFor(there, 4000));
      await waitFor(`__rec.done`, 3000);
      return { ...fadeIn(await b.eval(`__rec.frames`), quick), reached };
    };
    type Across = Awaited<ReturnType<typeof across>>;
    const allFaded = (r: Record<string, Across>) => Object.values(r).every((x) => x.ok && x.reached);
    const q = (sel: string) => `document.querySelector(${JSON.stringify(sel)})`;
    const cursorIn = (file: string) => `(() => { const c = [...document.querySelectorAll(".codeview-host diffs-container")].find(x => x.shadowRoot.querySelector("[data-title]")?.textContent === ${JSON.stringify(file)}); return [...(c?.shadowRoot.querySelectorAll('[data-content] > [data-stet-mark~="cursor"]') ?? [])].map(r => +r.getAttribute("data-line")); })()`;
    const guideTo = (sel: string) => `!${q(".guide")} && ${sel}`;
    const guideTrips: Record<string, Across> = {};
    guideTrips.spaceUG = await across(() => keys(" ", "u", "g"), q(".guide .guide-step"));
    guideTrips.esc = await across(() => keys(KEY.Escape), `!${q(".guide")}`);
    await keys("]", "b");
    await waitFor(`${cursorIn("src/Guide.kt")}.length === 0 && !document.querySelector(".view-fade")`, 3000);
    await keys(" ", "u", "g");
    await waitFor(q(".guide .guide-step"), 3000);
    await keys("{", "{", "{");
    guideTrips.enter = await across(() => keys(KEY.Enter), guideTo(`${cursorIn("src/Guide.kt")}.join() === "10" && location.hash.endsWith("line=10-12")`));
    await keys(" ", "u", "g");
    await waitFor(q(".guide .guide-step"), 3000);
    guideTrips.openInDiff = await across(() => b.eval(`document.querySelector(".guide .guide-step[data-step='2'] a.guide-open").click(); true`), guideTo(`location.hash.endsWith("file=src%2FGuideUtil.kt")`));
    check("the Guide tab and the Diff fade into each other: Space u g, Esc, Enter on a step and open in Diff, each landing where it goes", allFaded(guideTrips), guideTrips);

    const pages: Record<string, Across> = {};
    await b.eval(`location.hash = "#/compare/${blameB}..${guideV}?file=src%2FGuide.kt&line=11"; true`);
    await waitFor(`${cursorIn("src/Guide.kt")}.join() === "11" && !document.querySelector(".view-fade")`, 4000);
    pages.open = await across(() => keys(KEY.Enter), `location.hash.startsWith("#/thread/") && ${q(".detail .code-area diffs-container")}`, true);
    pages.back = await across(() => keys(KEY.Escape), `location.hash.startsWith("#/compare/${blameB}..${guideV}") && ${q(".codeview-host diffs-container")}`, true);
    await b.eval(`document.querySelector(".codeview-host").scrollTop = 1e6; true`);
    pages.gt = await across(() => keys("g", "t"), `["10", "11"].includes(${cursorIn("src/Guide.kt")}.join())`, true);
    check("a thread page and the Changes page fade into each other within 0.6 s: opening a thread, Esc back to the changes, gt back to the thread", allFaded(pages), pages);

    const jumpsHere: Record<string, Across> = {};
    jumpsHere.nextFile = await across(() => keys("]", "b"), `${cursorIn("src/Guide.kt")}.length === 0`, true);
    await b.eval(`[...document.querySelectorAll(".side-tabs button")].find(x => x.textContent.startsWith("Files")).click(); true`);
    jumpsHere.filesClick = await across(() => b.eval(`[...document.querySelectorAll(".file-row")].find(r => r.querySelector(".file-name")?.textContent === "GuideOther.kt").querySelector(".file-link").click(); true`), `[...document.querySelectorAll(".file-row.active .file-name")].map(x => x.textContent).join() === "GuideOther.kt"`, true);
    jumpsHere.lineLink = await across(() => b.eval(`location.hash = "#/compare/${blameB}..${guideV}?file=src%2FGuide.kt&line=10-11"; true`), `${cursorIn("src/Guide.kt")}.join() === "10"`, true);
    await chord([KEY.Control], "f");
    await waitFor(`document.activeElement?.id === "diff-search"`, 2000);
    await b.eval(`(() => { const i = document.getElementById("diff-search"); i.value = "util2"; i.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
    await waitFor(`document.querySelectorAll(".search .hit").length === 1`, 4000);
    jumpsHere.searchHit = await across(() => keys(KEY.Enter), `[...document.querySelectorAll(".codeview-host diffs-container")].some(c => c.shadowRoot.querySelector("[data-title]")?.textContent === "src/GuideUtil.kt" && c.shadowRoot.querySelector('[data-stet-mark~="hit-current"]'))`, true);
    await b.eval(`document.activeElement?.blur(); true`);
    check("jumps on the Changes page fade over to where they go within 0.6 s: ]b, a click in Files, a link to lines, a search match", allFaded(jumpsHere), jumpsHere);

    const ranges: Record<string, Across> = {};
    const titled = (from: number | string, to: number) => `location.hash === "#/compare/${from}..${to}" && ${q(".range-title")}?.textContent.includes("v${to}")`;
    ranges.strip = await across(
      () => b.eval(`[...document.querySelectorAll(".vstrip .vstep")].find(s => s.querySelector(".vlabel")?.firstChild?.textContent === "v${blameA}").querySelector(".vbody").click(); true`),
      titled(blameA - 1, blameA),
    );
    ranges.toLater = await across(() => keys("]", "v"), titled(blameA - 1, blameB));
    ranges.toEarlier = await across(() => keys("[", "v"), titled(blameA - 1, blameA));
    check("a change of the version range fades over to the new range: a click on the version strip, ]v and [v", allFaded(ranges), ranges);

    // a key while the copy is there takes it away and acts on the new view at once
    await b.eval(`location.hash = "#/compare/${blameB}..${guideV}?file=src%2FGuide.kt&line=12"; true`);
    await waitFor(`${cursorIn("src/Guide.kt")}.join() === "12" && !document.querySelector(".view-fade")`, 4000);
    await keys(" ", "u", "g");
    await waitFor(`${q(".guide .guide-step")} && !document.querySelector(".view-fade")`, 3000);
    await keys(KEY.Escape);
    const escCopy = await waitFor(`!!document.querySelector(".view-fade")`, 1000);
    await keys("j");
    const afterEscJ = await b.eval(`({ copy: !!document.querySelector(".view-fade"), guide: !!${q(".guide")}, cursor: ${cursorIn("src/Guide.kt")} })`);
    await keys("]", "b");
    const bCopy = await waitFor(`!!document.querySelector(".view-fade")`, 1000);
    await keys("j");
    const afterBJ = await b.eval(`({ copy: !!document.querySelector(".view-fade"), inGuideKt: ${cursorIn("src/Guide.kt")}.length })`);
    check(
      "a key during the fade takes the copy away at once and acts on the new view: j after Esc from the Guide moves the Diff's cursor, j after ]b moves it in the next file",
      !!escCopy && !afterEscJ.copy && !afterEscJ.guide && afterEscJ.cursor.join() === "13" && !!bCopy && !afterBJ.copy && afterBJ.inGuideKt === 0,
      { escCopy, afterEscJ, bCopy, afterBJ },
    );

    await b.eval(`window.__matchMedia = window.matchMedia; window.matchMedia = (q) => /reduced-motion/.test(q) ? { matches: true, media: q, addEventListener() {}, removeEventListener() {} } : window.__matchMedia(q); true`);
    const still: Record<string, Across> = {};
    still.guide = await across(() => keys(" ", "u", "g"), q(".guide .guide-step"));
    still.diff = await across(() => keys(KEY.Escape), `!${q(".guide")}`);
    still.nextFile = await across(() => keys("]", "b"), "true");
    still.range = await across(() => keys("{"), `location.hash === "#/compare/${blameA}..${guideV}"`);
    await b.eval(`window.matchMedia = window.__matchMedia; true`);
    check("with prefers-reduced-motion the view changes at once: no copy over the guide, the diff, a jump or another range", Object.values(still).every((x) => x.on === null && x.reached), still);

    await b.eval(`location.hash = "#/drafts"; true`);
    await waitFor(`document.querySelector(".ask-guide input:not([disabled])")`, 5000);
    await click(".ask-guide input");
    await click(".submit-actions .btn.primary");
    await waitFor(`location.hash.startsWith("#/compare")`, 5000);
    const guideAsked = JSON.parse(run(repo, ["bun", CLI, "status", "--json"])).guide;
    writeFileSync(join(repo, "src/test/GuideTest.kt"), Array.from({ length: 120 }, (_, i) => `    @Test fun t${i + 1}() = assertEquals(${i + 1}, ${i + 1})`).join("\n") + "\n");
    writeFileSync(join(repo, "src/Guide.kt"), guideKt.replace("val g11 = ELEVEN", "val g11 = TEN + 1"));
    run(repo, ["git", "add", "-A"]);
    writeFileSync(guideMd, "# Eleven\n\n1. Eleven is ten and one now, as #" + guideCard + " asked.\n   src/Guide.kt:11\n2. A test for each.\n   src/test/GuideTest.kt\n");
    const answer = JSON.parse(run(repo, ["bun", CLI, "version", "create", "--label", "guide asked", "--guide", guideMd, "--json"])).version as { number: number; guideRequested?: boolean };
    await b.eval(`location.hash = "#/compare/${guideV}..${answer.number}"; true`);
    const openedOnGuide = await waitFor(`(() => { const r = document.querySelector(".guide .guide-ref[data-key='2.0']"); return r?.querySelector(".guide-unfold") ? { title: document.querySelector(".guide-title")?.textContent, folded: r.classList.contains("folded"), bar: r.querySelector(".guide-unfold").textContent } : null; })()`, 10000);
    await waitFor(`document.querySelector(".guide .guide-ref[data-key='1.0'] diffs-container")?.shadowRoot?.querySelector("[data-column-number]")`, 5000);
    await b.screenshot(join(OUT, "shots", "ui-check-guide-asked.png"));
    await keys(KEY.Escape);
    await waitFor(`!document.querySelector(".guide")`, 2000);
    await b.eval(`location.hash = "#/compare/${blameB}..${guideV}"; true`);
    await waitFor(`document.querySelector(".guide-tabs")`, 5000);
    await b.eval(`location.hash = "#/compare/${guideV}..${answer.number}"; true`);
    await waitFor(`document.querySelector(".guide-tabs") && document.querySelector(".range-title")?.textContent.includes("v${answer.number}")`, 5000);
    await sleep(500);
    const stayedOnDiff = await b.eval(`!document.querySelector(".guide")`);
    check(
      "asked for at submit: stet status tells the agent (guide: requested); the version that answers opens on the Guide tab, a test of 120 lines folded, and once left for the diff it stays there",
      guideAsked === "requested" && answer.guideRequested === true && openedOnGuide?.title === "Eleven" && openedOnGuide.folded && openedOnGuide.bar === "▸ show 120 lines" && stayedOnDiff === true,
      { guideAsked, answer, openedOnGuide, stayedOnDiff },
    );

    const guidesSetting = () => {
      const store = new Store(join(repo, ".git", "stet", "review.db"));
      try {
        return store.meta("agent.guide");
      } finally {
        store.db.close();
      }
    };
    const guidesSwitch = `[...document.querySelectorAll(".guide-setting button")].map(x => x.textContent + (x.classList.contains("on") ? "*" : "")).join()`;
    await b.eval(`location.hash = "#/drafts"; true`);
    const switchBefore = await waitFor(`document.querySelector(".guide-setting") ? ${guidesSwitch} : null`, 5000);
    await b.eval(`[...document.querySelectorAll(".guide-setting button")].find(x => x.textContent === "off").click(); true`);
    const switchOff = await waitFor(`${guidesSwitch} === "on,off*" ? ${guidesSwitch} : null`, 5000);
    const storedOff = guidesSetting();
    await b.eval(`[...document.querySelectorAll(".guide-setting button")].find(x => x.textContent === "on").click(); true`);
    const switchOn = await waitFor(`${guidesSwitch} === "on*,off" ? ${guidesSwitch} : null`, 5000);
    const storedOn = guidesSetting();
    check(
      "the Drafts page's switch turns guides off and on for the repository: agent.guide in its settings",
      switchBefore === "on*,off" && !!switchOff && storedOff === "off" && !!switchOn && storedOn === "on",
      { switchBefore, switchOff, storedOff, switchOn, storedOn },
    );

    // without a toast left over from an earlier step over the buttons; Preact still owns the element, so it stays
    const plainShot = async (name: string) => {
      await b.eval(`document.querySelector(".toast")?.style.setProperty("visibility", "hidden"); true`);
      await b.screenshot(join(OUT, "shots", name));
      await b.eval(`document.querySelector(".toast")?.style.removeProperty("visibility"); true`);
    };
    const settle = JSON.parse(run(repo, ["bun", CLI, "comment", "add", "--file", "src/Zbig.kt", "--range", "50-51", "--body", "a block to configure the columns?", "--as", "reviewer", "--json"])).id as number;
    run(repo, ["bun", CLI, "reply", String(settle), "--intent", "answered", "--body", "I wrote the idea up in docs/x.md", "--json"]);
    await b.eval(`location.hash = "#/thread/${settle}"; true`);
    await waitFor(`document.querySelector(".detail-head .tid")?.textContent === "#${settle}" && document.querySelector(".head-actions .resolve-msg")`, 8000);
    await click(".head-actions .resolve-msg");
    const boxByClick = await waitFor(`document.activeElement?.closest(".resolve-box") ? document.querySelector(".resolve-box-head")?.textContent : null`, 3000);
    await keys(KEY.Escape);
    const resolveBoxClosed = await waitFor(`!document.querySelector(".resolve-box")`, 2000);
    await keys(" ", "r", "x");
    const boxByKey = await waitFor(`document.activeElement?.closest(".resolve-box") ? true : null`, 3000);
    await keys(..."yes, let's do it".split(""));
    await sleep(200);
    await plainShot("ui-check-resolve-message.png");
    await chord([KEY.Control], "s");
    const pending = await waitFor(`!document.querySelector(".resolve-box") && [...document.querySelectorAll(".comment .badge")].some(x => x.textContent === "✓ resolves the thread when sent") ? document.querySelector(".state-strip")?.textContent : null`, 5000);
    const stillOpen = await b.eval(`[...document.querySelectorAll(".head-actions button")].some(x => x.textContent === "Resolve")`);
    check(
      "Resolve with message (the button, Esc closes it, Space r x) saves a draft that leaves the thread open until the review is submitted",
      /Resolve with message/.test(boxByClick ?? "") && !!resolveBoxClosed && !!boxByKey && /resolves this thread when you submit/.test(pending ?? "") && stillOpen === true,
      { boxByClick, resolveBoxClosed, boxByKey, pending, stillOpen },
    );

    await b.eval(`location.hash = "#/drafts"; true`);
    const listedDraft = await waitFor(`(() => { const d = [...document.querySelectorAll(".drafts .draft")].find(x => x.querySelector(".draft-head a")?.textContent.startsWith("#${settle} ")); return d ? { mark: d.querySelector(".resolves")?.textContent ?? null, body: d.querySelector(".draft-head ~ *")?.textContent ?? null } : null; })()`, 5000);
    await plainShot("ui-check-resolve-drafts.png");
    await click(".submit-actions .btn.primary");
    const sentToast = await waitFor(`/#${settle} resolved with your message/.test(document.querySelector(".toast")?.textContent ?? "") ? document.querySelector(".toast").textContent : null`, 5000);
    // a submit goes back to the compare after the toast: a jump made before that would be undone
    await waitFor(`location.hash !== "#/drafts"`, 5000);
    await b.eval(`location.hash = "#/thread/${settle}"; true`);
    const settledView = await waitFor(`(() => { const badge = [...document.querySelectorAll(".head-badges .badge")].map(x => x.textContent).find(x => x === "✓ resolved: go"); const strip = document.querySelector(".state-strip.resolved")?.textContent ?? ""; const last = [...document.querySelectorAll(".comment .msg")].pop(); return badge && /with your message/.test(strip) ? { strip, last: last?.textContent ?? null } : null; })()`, 8000);
    await plainShot("ui-check-resolve-settled.png");
    const agentSees = JSON.parse(run(repo, ["bun", CLI, "status", "--json"])) as { settled: { id: number; message: string }[] };
    check(
      "the Drafts page lists it as resolving the thread; submitting resolves the thread as go, it shows the message, and stet status gives it to the agent under settled",
      listedDraft?.mark === "✓ resolves the thread" && /yes, let's do it/.test(listedDraft.body ?? "") && !!sentToast &&
        /✓ resolved with this/.test(settledView?.last ?? "") && /yes, let's do it/.test(settledView?.last ?? "") &&
        agentSees.settled.some((s) => s.id === settle && s.message === "yes, let's do it"),
      { listedDraft, sentToast, settledView, settled: agentSees.settled },
    );

    // a step whose lines the diff viewer gets without the changes around them, which add lines above and below
    const steps = (edit: (i: number) => string | null) => Array.from({ length: 60 }, (_, i) => edit(i + 1) ?? `val s${i + 1} = ${i + 1}`).join("\n") + "\n";
    const line30 = "val s30 = listOf(\"thirty\", \"old\", \"value\", \"with\", \"many\", \"words\", \"on\", \"one\", \"line\")";
    writeFileSync(join(repo, "src/Steps.kt"), steps((i) => (i === 30 ? line30 : null)));
    run(repo, ["git", "add", "-A"]);
    const stepsA = JSON.parse(run(repo, ["bun", CLI, "version", "create", "--label", "steps", "--json"])).version.number as number;
    writeFileSync(join(repo, "src/Steps.kt"), steps((i) => (i === 5 ? "val a1 = 1\nval a2 = 2\nval a3 = 3\nval s5 = 5" : i === 30 ? line30.replace("old", "new") : i === 40 ? "val s40 = 40\nval b1 = 1\nval b2 = 2\nval b3 = 3\nval b4 = 4" : null)));
    run(repo, ["git", "add", "-A"]);
    writeFileSync(guideMd, "# Thirty\n\n1. Thirty is new.\n   src/Steps.kt:33\n");
    const stepsB = JSON.parse(run(repo, ["bun", CLI, "version", "create", "--label", "steps guided", "--guide", guideMd, "--json"])).version.number as number;
    await b.eval(`window.__drawErrors = []; window.addEventListener("error", (e) => __drawErrors.push(String(e.message))); window.addEventListener("unhandledrejection", (e) => __drawErrors.push(String(e.reason?.message ?? e.reason))); const ce = console.error; console.error = (...a) => { __drawErrors.push(a.map(String).join(" ")); ce(...a); }; true`);
    await b.eval(`location.hash = "#/compare/${stepsA}..${stepsB}"; true`);
    await waitFor(`document.querySelector(".guide-tabs") && document.querySelector(".range-title")?.textContent.includes("v${stepsB}")`, 10000);
    if (!(await b.eval(`!!document.querySelector(".guide")`))) await keys(" ", "u", "g");
    const stepRows = `(() => { const c = document.querySelector(".guide .guide-ref[data-key='1.0'] diffs-container"); const side = (s) => [...(c?.shadowRoot.querySelectorAll("code[data-" + s + "] [data-content] > [data-line]") ?? [])].map(r => r.getAttribute("data-line") + " " + r.textContent); return { old: side("deletions"), now: side("additions") }; })()`;
    const stepShown = await waitFor(`(() => { const r = ${stepRows}; return r.old.length ? r : null; })()`, 8000);
    await b.eval(`document.querySelector(".guide .guide-ref[data-key='1.0']").scrollIntoView({ block: "start" }); true`);
    await sleep(300);
    await b.eval(`document.querySelector(".guide .guide-ref[data-key='1.0'] diffs-container").shadowRoot.querySelector("[data-expand-up], [data-expand-both]")?.click(); true`);
    const stepMore = await waitFor(`(() => { const r = ${stepRows}; return r.now.length > 7 ? r.now.length : null; })()`, 3000);
    const oldCell = await b.eval(`(() => { const c = document.querySelector(".guide .guide-ref[data-key='1.0'] diffs-container"); const el = c.shadowRoot.querySelector("code[data-deletions] [data-column-number='30']"); const r = el.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`) as { x: number; y: number };
    await pointer([{ type: "pointerMove", x: oldCell.x, y: oldCell.y }, { type: "pointerDown", button: 0 }, { type: "pointerUp", button: 0 }]);
    const stepBox = await waitFor(`document.activeElement?.tagName === "TEXTAREA" ? (document.querySelector(".guide .guide-ref[data-key='1.0'] .new-thread .note")?.textContent ?? null) : null`, 3000);
    await keys(..."why was it old?".split(""));
    await chord([KEY.Control], "s");
    await waitFor(`!document.querySelector(".guide .new-thread")`, 5000);
    const oldDraft = (JSON.parse(run(repo, ["bun", CLI, "threads", "list", "--drafts", "--as", "reviewer", "--json"])) as { path: string; side: string; range: { start: number; end: number }; version: number | null; excerpt: string[]; title: string }[]).find((t) => t.title === "why was it old?");
    const drawErrors = await b.eval(`window.__drawErrors.filter(e => /mismatch|decoration|iterateOverDiff/.test(e))`);
    const textOf = (n: number) => `val s${n} = ${n}`;
    check(
      "a step whose file has changes left out above and below that add lines shows its lines, each on both sides, without an error; its bars open more lines, and a comment on its old side lands on that old line",
      (drawErrors as string[]).length === 0 &&
        JSON.stringify(stepShown?.old) === JSON.stringify([...[27, 28, 29].map((n) => `${n} ${textOf(n)}`), `30 ${line30}`, ...[31, 32, 33].map((n) => `${n} ${textOf(n)}`)]) &&
        JSON.stringify(stepShown?.now) === JSON.stringify([...[30, 31, 32].map((n) => `${n} ${textOf(n - 3)}`), `33 ${line30.replace("old", "new")}`, ...[34, 35, 36].map((n) => `${n} ${textOf(n - 3)}`)]) &&
        !!stepMore && /removed lines/.test(stepBox ?? "") && /lines 30/.test(stepBox ?? "") &&
        oldDraft?.side === "old" && oldDraft.range.start === 30 && oldDraft.range.end === 30 && oldDraft.version === stepsA && oldDraft.excerpt.join("\n").includes("old"),
      { drawErrors, stepShown, stepMore, stepBox, oldDraft },
    );

    // A step on a Markdown file: rendered as on the Changes page, only the step's blocks shown, the switch to its code.
    const guideMdText = (v: number) => ["# Guide md", "", ...Array.from({ length: 12 }, (_, i) => [`Paragraph ${i + 1}${v === 2 && (i === 1 || i === 8) ? ", now changed" : ""}.`, ""]).flat()].join("\n");
    writeFileSync(join(repo, "docs/guide-md.md"), guideMdText(1));
    run(repo, ["git", "add", "-A"]);
    const guideMdA = JSON.parse(run(repo, ["bun", CLI, "version", "create", "--label", "guide md", "--json"])).version.number as number;
    writeFileSync(join(repo, "docs/guide-md.md"), guideMdText(2));
    run(repo, ["git", "add", "-A"]);
    writeFileSync(guideMd, "# Nine\n\n1. Paragraph nine changes.\n   docs/guide-md.md:19\n");
    const guideMdB = JSON.parse(run(repo, ["bun", CLI, "version", "create", "--label", "guide md steps", "--guide", guideMd, "--json"])).version.number as number;
    const mdRef = ".guide .guide-ref[data-key='1.0']";
    const mdRefState = `(() => { const r = document.querySelector("${mdRef}"); const v = r?.querySelector(".md-view"); return r ? { toggle: r.querySelector(".guide-ref-head .md-toggle")?.textContent ?? null, blocks: v ? [...v.querySelectorAll(".md-cell > [data-start]")].map(e => e.closest(".md-cell").dataset.side + ":" + e.dataset.start) : null, folds: v ? [...v.querySelectorAll(".md-fold .md-fold-text")].map(e => e.textContent) : null, lines: [...(r.querySelector("diffs-container")?.shadowRoot.querySelectorAll("code[data-additions] [data-column-number]") ?? [])].map(e => +e.getAttribute("data-column-number")).join() } : null; })()`;
    await b.eval(`location.hash = "#/compare/${guideMdA}..${guideMdB}"; true`);
    await waitFor(`document.querySelector(".guide-tabs") && document.querySelector(".range-title")?.textContent.includes("v${guideMdB}")`, 10000);
    if (!(await b.eval(`!!document.querySelector(".guide")`))) await keys(" ", "u", "g");
    const mdStep = await waitFor(`(() => { const s = ${mdRefState}; return s?.blocks?.length ? s : null; })()`, 10000);
    await b.eval(`document.querySelector("${mdRef}").scrollIntoView({ block: "start" }); true`);
    await sleep(300);
    await b.screenshot(join(OUT, "shots", "ui-check-guide-markdown.png"));
    await b.eval(`window.__faded = false; window.__fadeSeen = new MutationObserver(() => { if (document.querySelector(".view-fade")) window.__faded = true; }); window.__fadeSeen.observe(document.body, { childList: true }); true`);
    await click(`${mdRef} .md-toggle`);
    const mdAsCode = await waitFor(`(() => { const s = ${mdRefState}; return s?.lines ? s : null; })()`, 5000);
    const mdFaded = await b.eval(`(() => { window.__fadeSeen.disconnect(); return window.__faded; })()`);
    await click(`${mdRef} .md-toggle`);
    const mdBack = await waitFor(`(() => { const s = ${mdRefState}; return s?.blocks?.length ? s : null; })()`, 5000);
    check(
      "a guide step on a Markdown file shows it rendered, as compare.markdown says: the step's blocks, the rest folded with the change outside the step; its switch shows the step's lines as code with three around them, fading the rendered view out, and back",
      mdStep?.toggle === "‹/› code" && JSON.stringify(mdStep.blocks) === JSON.stringify(["old:19", "new:19"]) && JSON.stringify(mdStep.folds) === JSON.stringify(["⋯ 18 lines folded", "⋯ 6 lines folded"]) &&
        mdAsCode?.toggle === "¶ rendered" && mdAsCode.lines === "16,17,18,19,20,21,22" && !mdAsCode.blocks && mdFaded === true &&
        mdBack?.toggle === "‹/› code" && JSON.stringify(mdBack.blocks) === JSON.stringify(["old:19", "new:19"]),
      { mdStep, mdAsCode, mdFaded, mdBack },
    );

    const mdBlock = `${mdRef} .md-cell[data-side="new"] p[data-start="19"]`;
    await b.eval(`document.querySelector(${JSON.stringify(mdBlock)}).scrollIntoView({ block: "center" }); true`);
    await sleep(300);
    // a click into the step first takes the keys to it: the guide's head gets its shorter hint and the text moves up
    await click(mdBlock);
    await sleep(300);
    const mdBlockAt = await rect(mdBlock);
    await pointer([{ type: "pointerMove", x: mdBlockAt!.x, y: mdBlockAt!.y }]);
    await waitFor(`document.querySelector("${mdRef} .md-gutter .md-plus")`, 3000);
    await click(`${mdRef} .md-gutter .md-plus`);
    const mdGuideBox = await waitFor(`(() => { const n = document.querySelector("${mdRef} .md-view .new-thread .note")?.textContent; return n && document.activeElement?.tagName === "TEXTAREA" ? { note: n, framed: document.querySelector(".guide").classList.contains("code-focus"), cursor: [...document.querySelectorAll("${mdRef} .md-cursor")].map(e => e.dataset.start) } : null; })()`, 3000);
    await b.screenshot(join(OUT, "shots", "ui-check-guide-markdown-comment.png"));
    await keys(..."why nine?".split(""));
    await chord([KEY.Control], "s");
    const mdGuideCard = await waitFor(`(() => { const m = document.querySelector("${mdRef} .md-view .md-threads .thread-mini"); return m && !document.querySelector(".guide .new-thread") ? +m.getAttribute("data-thread") : null; })()`, 5000);
    const mdGuideDraft = (JSON.parse(run(repo, ["bun", CLI, "threads", "list", "--drafts", "--as", "reviewer", "--json"])) as { id: number; path: string; side: string; range: { start: number; end: number } }[]).find((t) => t.id === mdGuideCard);
    check(
      "+ on a rendered block of a guide step opens the comment box on the block's lines, the cursor on it; Ctrl+S saves a draft there, shown on the block",
      /New thread on docs\/guide-md\.md \(v\d+\) · lines 19/.test(mdGuideBox?.note ?? "") && mdGuideBox?.framed === true && JSON.stringify(mdGuideBox.cursor) === JSON.stringify(["19"]) &&
        mdGuideDraft?.path === "docs/guide-md.md" && mdGuideDraft.side === "new" && mdGuideDraft.range.start === 19 && mdGuideDraft.range.end === 19,
      { mdGuideBox, mdGuideCard, mdGuideDraft },
    );
    const mdJumpAt = await rect(mdBlock);
    await pointer([{ type: "pointerMove", x: mdJumpAt!.x, y: mdJumpAt!.y }]);
    await waitFor(`document.querySelector("${mdRef} .md-gutter .md-jump")`, 3000);
    await click(`${mdRef} .md-gutter .md-jump`);
    const mdJumped = await waitFor(`(() => { const r = document.querySelector("${mdRef}"); const rows = [...(r.querySelector("diffs-container")?.shadowRoot.querySelectorAll('code[data-additions] [data-content] > [data-stet-mark~="cursor"]') ?? [])]; return rows.length ? { cursor: rows.map(x => x.getAttribute("data-line")).join(), toggle: r.querySelector(".md-toggle")?.textContent } : null; })()`, 5000);
    await click(`${mdRef} .md-toggle`);
    const mdJumpBack = await waitFor(`(() => { const c = [...document.querySelectorAll("${mdRef} .md-cursor")].map(e => e.closest(".md-cell").dataset.side + ":" + e.dataset.start); return c.length ? c : null; })()`, 5000);
    check(
      "‹/› beside a rendered block of a guide step shows the step as code with the cursor on the block's line; back to rendered the cursor is on the block again",
      mdJumped?.cursor === "19" && mdJumped.toggle === "¶ rendered" && JSON.stringify(mdJumpBack) === JSON.stringify(["new:19"]),
      { mdJumped, mdJumpBack },
    );

    run(repo, ["bun", CLI, "config", "set", "compare.markdown", "code"]);
    await b.navigate("about:blank");
    await b.navigate(url);
    await b.eval(`location.hash = "#/compare/${guideMdA}..${guideMdB}"; true`);
    await waitFor(`document.querySelector(".guide-tabs") && document.querySelector(".range-title")?.textContent.includes("v${guideMdB}")`, 10000);
    if (!(await b.eval(`!!document.querySelector(".guide")`))) await keys(" ", "u", "g");
    const mdStepAsCode = await waitFor(`(() => { const s = ${mdRefState}; return s?.lines ? s : null; })()`, 10000);
    run(repo, ["bun", CLI, "config", "set", "compare.markdown", "--unset"]);
    await b.navigate("about:blank");
    await b.navigate(url);
    await b.eval(csp);
    check("with compare.markdown code a guide step on a Markdown file opens as code", mdStepAsCode?.toggle === "¶ rendered" && !mdStepAsCode.blocks && mdStepAsCode.lines === "16,17,18,19,20,21,22", mdStepAsCode);

    // The cursor follows the mouse: a comment started with the mouse puts it on its lines, and once the wheel took the
    // cursor off screen the keys go on from the code on screen. + takes every line, or rendered block, of a text selection.
    mkdirSync(join(repo, "docs"), { recursive: true });
    writeFileSync(join(repo, "docs/cursor.md"), "# Cursor\n\nStart.\n");
    run(repo, ["git", "add", "-A"]);
    const curA = JSON.parse(run(repo, ["bun", CLI, "version", "create", "--label", "cursor", "--json"])).version.number as number;
    writeFileSync(join(repo, "src/Scroll.kt"), Array.from({ length: 300 }, (_, i) => `val v${i + 1} = "line ${i + 1} of a long file"`).join("\n") + "\n");
    writeFileSync(join(repo, "docs/cursor.md"), "# Cursor\n\nStart.\n\nThe first paragraph of the new text, long enough to start a selection in.\n\nThe second paragraph, where the selection ends.\n\nA third paragraph, left alone.\n");
    run(repo, ["git", "add", "-A"]);
    const curB = JSON.parse(run(repo, ["bun", CLI, "version", "create", "--label", "cursor and mouse", "--json"])).version.number as number;
    const scrollKt = `[...document.querySelectorAll(".codeview-host diffs-container")].find(c => c.shadowRoot?.querySelector("[data-title]")?.textContent === "src/Scroll.kt")`;
    const ktCursor = () => b.eval(`(() => { const r = ${scrollKt}?.shadowRoot.querySelector('[data-content] > [data-stet-mark~="cursor"]'); return r ? +r.getAttribute("data-line") : null; })()`) as Promise<number | null>;
    // the first and the last line at least half on screen, under the file's sticky header
    const ktSeen = () =>
      b.eval(`(() => { const h = document.querySelector(".codeview-host").getBoundingClientRect(); const top = h.top + 48; const n = [...${scrollKt}.shadowRoot.querySelectorAll("[data-content] > [data-line]")].filter(r => { const x = r.getBoundingClientRect(); return Math.min(x.bottom, h.bottom) - Math.max(x.top, top) >= x.height / 2; }).map(r => +r.getAttribute("data-line")); return [Math.min(...n), Math.max(...n)]; })()`) as Promise<[number, number]>;
    const ktTop = () => b.eval(`document.querySelector(".codeview-host").scrollTop`) as Promise<number>;
    const wheelBy = async (dy: number) => {
      const h = await rect(".codeview-host");
      await b.send("input.performActions", { context: b.context, actions: [{ type: "wheel", id: "wheel", actions: [{ type: "scroll", x: h!.x, y: h!.y, deltaX: 0, deltaY: dy }] }] });
      await sleep(700);
    };
    // a point in a line's text (`dx` px into it) or on its number, in a file's code in `host`
    const linePoint = (host: string, n: number, where: "text" | "number", dx = 0) =>
      b.eval(`(() => { const el = [...${host}.shadowRoot.querySelectorAll(${JSON.stringify(where === "text" ? `[data-content] > [data-line="${n}"]` : `[data-column-number="${n}"]`)})].pop(); const r = el.getBoundingClientRect(); return { x: Math.round(r.left + (${where === "text" ? `40 + ${dx}` : "r.width / 2"})), y: Math.round(r.top + r.height / 2) }; })()`) as Promise<{ x: number; y: number }>;
    const plusAt = async (host: string, n: number) => {
      const at = await linePoint(host, n, "number");
      await pointer([{ type: "pointerMove", x: at.x + 30, y: at.y }, { type: "pointerMove", x: at.x, y: at.y }]);
      await sleep(300);
      const btn = (await b.eval(`(() => { const r = ${host}.shadowRoot.querySelector("button")?.getBoundingClientRect(); return r && r.width ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null; })()`)) as { x: number; y: number } | null;
      if (btn) await pointer([{ type: "pointerMove", x: btn.x, y: btn.y }, { type: "pointerDown", button: 0 }, { type: "pointerUp", button: 0 }]);
      return !!btn;
    };
    const dragText = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
      await pointer([{ type: "pointerMove", x: from.x, y: from.y }, { type: "pointerDown", button: 0 }, { type: "pointerMove", x: to.x, y: to.y, duration: 200 }, { type: "pointerUp", button: 0 }]);
      await sleep(200);
      return b.eval(`document.getSelection()?.toString() ?? ""`) as Promise<string>;
    };
    const boxNote = (scope: string) => waitFor(`document.querySelector(${JSON.stringify(`${scope} .new-thread .note`)})?.textContent ?? null`, 3000) as Promise<string | null>;
    mkdirSync(join(OUT, "cursor-mouse"), { recursive: true });

    await b.eval(`location.hash = "#/compare/${curA}..${curB}"; true`);
    await waitFor(`${scrollKt}?.shadowRoot.querySelector("[data-column-number='1']")`, 10000);
    await sleep(500);
    await b.eval(`document.activeElement?.blur(); true`);
    await keys("g", "g", "j", "j", "j");
    await sleep(300);
    const keyedAt = await ktCursor();
    await wheelBy(3000);
    const [shownFrom] = await ktSeen();
    const mouseLine = shownFrom + 5;
    await plusAt(scrollKt, mouseLine);
    const mouseBox = await boxNote(".codeview-host");
    await cancel();
    const scrolledTo = await ktTop();
    await keys("j");
    await sleep(400);
    const afterMouse = { cursor: await ktCursor(), moved: (await ktTop()) - scrolledTo };
    check(
      "j near the top, the wheel far down, a comment with the mouse: the cursor is on the comment's line, so j goes on below it instead of back to the top",
      keyedAt === 4 && !!mouseBox?.includes(`lines ${mouseLine}`) && afterMouse.cursor === mouseLine + 1 && Math.abs(afterMouse.moved) < 100,
      { keyedAt, mouseLine, mouseBox, afterMouse },
    );

    await wheelBy(1500);
    const downView = await ktSeen();
    await keys("j");
    await sleep(400);
    const fromTop = await ktCursor();
    await wheelBy(-800);
    const upView = await ktSeen();
    await keys("k");
    await sleep(400);
    const fromBottom = await ktCursor();
    check(
      "after the wheel takes the cursor off screen, j goes on from the first line on screen and k from the last, as in Vim",
      fromTop === downView[0] + 1 && fromBottom === upView[1] - 1,
      { downView, fromTop, upView, fromBottom },
    );

    const [selFrom] = await ktSeen();
    const selText = await dragText(await linePoint(scrollKt, selFrom + 3, "text", 30), await linePoint(scrollKt, selFrom + 5, "text", 60));
    await plusAt(scrollKt, selFrom + 9);
    const selBox = await boxNote(".codeview-host");
    const selCursor = await ktCursor();
    const selLeft = await b.eval(`document.getSelection()?.toString() ?? ""`);
    const selMarked = await waitFor(`(() => { const n = [...${scrollKt}.shadowRoot.querySelectorAll("[data-content] > [data-line][data-selected-line]")].map(e => +e.getAttribute("data-line")); return new Set(n).size >= 3 ? [...new Set(n)] : null; })()`, 3000);
    await b.screenshot(join(OUT, "cursor-mouse", "code-selection-plus.png"));
    check(
      "+ with text selected over 3 lines of code opens the box on those 3 lines, marked as picked, with the cursor on the last",
      selText.split("\n").length >= 3 && !!selBox?.includes(`lines ${selFrom + 3}–${selFrom + 5}`) && selCursor === selFrom + 5 && selLeft === "" && JSON.stringify(selMarked) === JSON.stringify([selFrom + 3, selFrom + 4, selFrom + 5]),
      { selFrom, selText, selBox, selCursor, selLeft, selMarked },
    );
    await cancel();

    const cursorMd = `.md-view[data-file="docs/cursor.md"]`;
    await keys("G");
    await waitFor(`document.querySelector('${cursorMd} p[data-start="7"]')`, 8000);
    await b.eval(`document.querySelector('${cursorMd} .md-cell[data-side="new"] p[data-start="5"]').scrollIntoView({ block: "center" }); true`);
    await sleep(500);
    // on its first line: the middle of a paragraph of two lines is the gap between them
    const para = (start: number, dx: number) => b.eval(`(() => { const r = document.querySelector('${cursorMd} .md-cell[data-side="new"] p[data-start="${start}"]').getBoundingClientRect(); return { x: Math.round(r.left + ${dx}), y: Math.round(r.top + Math.min(r.height / 2, 10)) }; })()`) as Promise<{ x: number; y: number }>;
    const mdSelected = await dragText(await para(5, 30), await para(7, 120));
    await pointer([{ type: "pointerMove", x: (await para(7, 10)).x, y: (await para(7, 10)).y }]);
    await waitFor(`document.querySelector(".md-gutter .md-plus")`, 3000);
    await click(".md-gutter .md-plus");
    const mdPicked = await boxNote(cursorMd);
    const mdCursor = await b.eval(`[...document.querySelectorAll(${JSON.stringify(`${cursorMd} .md-cursor`)})].map(e => e.dataset.start)`);
    const otherSide = await b.eval(`getComputedStyle(document.querySelector('${cursorMd} .md-cell[data-side="old"]')).userSelect`);
    await b.screenshot(join(OUT, "cursor-mouse", "markdown-selection-plus.png"));
    check(
      "in rendered Markdown a selection over 2 blocks, kept to its column, and + open the box on both blocks' lines, the cursor on the last block",
      mdSelected.includes("\n") && mdSelected.includes("The second") && otherSide === "none" && !!mdPicked?.includes("lines 5–7") && JSON.stringify(mdCursor) === JSON.stringify(["7"]),
      { mdSelected, otherSide, mdPicked, mdCursor },
    );
    await cancel();

    const curThread = JSON.parse(run(repo, ["bun", CLI, "comment", "add", "--file", "src/Scroll.kt", "--range", "150-150", "--at", String(curB), "--body", "why line 150?", "--as", "reviewer", "--json"])).id as number;
    await b.eval(`location.hash = "#/thread/${curThread}"; true`);
    const threadKt = `document.querySelector(".code-area diffs-container")`;
    await waitFor(`${threadKt}?.shadowRoot?.querySelector('[data-content] > [data-line="151"]')`, 8000);
    await sleep(500);
    const codeTop = () => b.eval(`Math.round(${threadKt}.getBoundingClientRect().top)`) as Promise<number>;
    const topBefore = await codeTop();
    const p147 = await linePoint(threadKt, 147, "text");
    await pointer([{ type: "pointerMove", x: p147.x, y: p147.y }, { type: "pointerDown", button: 0 }, { type: "pointerUp", button: 0 }]);
    await sleep(300);
    const topAfter = await codeTop();
    const clickedOn = await b.eval(`[...${threadKt}.shadowRoot.querySelectorAll("[data-content] > [data-stet-mark~=cursor]")].map(e => +e.getAttribute("data-line"))`);
    const keysOn = await b.eval(`!!document.querySelector(".code-area.code-focus")`);
    check(
      "on a thread page the first click into the code puts the keys there and selects the line clicked; the code does not move",
      JSON.stringify(clickedOn) === "[147]" && keysOn === true && topBefore === topAfter,
      { clickedOn, keysOn, topBefore, topAfter },
    );
    const threadSelected = await dragText(await linePoint(threadKt, 149, "text", 20), await linePoint(threadKt, 151, "text", 60));
    await plusAt(threadKt, 152);
    const threadBox = await boxNote(".code-area");
    const threadCursor = await b.eval(`[...${threadKt}.shadowRoot.querySelectorAll("[data-content] > [data-stet-mark~=cursor]")].map(e => +e.getAttribute("data-line"))`);
    check(
      "on a thread page a click on a line of its code puts the cursor there; + with text selected over 3 lines opens the box on those lines, the cursor on the last",
      JSON.stringify(clickedOn) === "[147]" && threadSelected !== "" && !!threadBox?.includes("lines 149–151") && JSON.stringify(threadCursor) === "[151]",
      { clickedOn, threadSelected, threadBox, threadCursor },
    );
    await cancel();
    // Two threads at one place: going back to one (gt) marks it unmistakably, and so does pointing at a card.
    writeFileSync(join(repo, "src/Spot.kt"), Array.from({ length: 90 }, (_, i) => `val p${i + 1} = ${i + 1}`).join("\n") + "\n");
    writeFileSync(join(repo, "docs/spot.md"), ["# Spot", "", ...Array.from({ length: 40 }, (_, i) => [`Paragraph ${i + 1}.`, ""]).flat()].join("\n"));
    run(repo, ["git", "add", "-A"]);
    const hlV = JSON.parse(run(repo, ["bun", CLI, "version", "create", "--label", "spot", "--json"])).version.number as number;
    const hlOn = (file: string, range: string, body: string) =>
      JSON.parse(run(repo, ["bun", CLI, "comment", "add", "--file", file, "--range", range, "--at", String(hlV), "--body", body, "--as", "reviewer", "--json"])).id as number;
    const hlA = hlOn("src/Spot.kt", "40-43", "why these four?");
    const hlB = hlOn("src/Spot.kt", "42-45", "and these?");
    const hlCode = `document.querySelector(".code-area diffs-container")?.shadowRoot`;
    const hlMarksNow = `(() => { const r = ${hlCode}; if (!r) return null; const rows = (t) => [...r.querySelectorAll('[data-content] > [data-stet-mark~="' + t + '"]')].map(e => +e.getAttribute("data-line")); const l = r.querySelector("[data-stet-label]");
        return { spot: rows("spot"), dim: rows("dim"), flash: rows("flash").length, label: l ? l.getAttribute("data-stet-label") + "@" + l.getAttribute("data-column-number") : null }; })()`;
    type HlMarks = { spot: number[]; dim: number[]; flash: number; label: string | null } | null;
    const hlMarks = () => b.eval(hlMarksNow) as Promise<HlMarks>;
    // scrolls the box that scrolls the code (its column, or the page) to its end
    const hlAway = () => b.eval(`(() => { let box = document.querySelector(".code-area").parentElement; while (box && !(box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement; (box ?? document.scrollingElement).scrollTop = 1e6; document.activeElement?.blur(); return box?.className ?? "page"; })()`);
    const hlScope = (name: string) => b.eval(`[...document.querySelectorAll(".code-label .seg button")].find(x => x.textContent === ${JSON.stringify(name)}).click(); true`);
    await pointer([{ type: "pointerMove", x: 5, y: 5 }]);
    await b.eval(`location.hash = "#/thread/${hlA}"; true`);
    await waitFor(`${hlCode}?.querySelector('[data-stet-mark~="focus"]')`, 10000);
    await hlScope("whole file");
    await waitFor(`${hlCode}?.querySelector("[data-column-number='90']")`, 5000);
    await hlAway();
    const hlButton = await waitFor(`document.querySelector(".thread-place .to-code")?.textContent ?? null`, 3000);
    await keys("g", "t");
    // the marks are drawn a frame or two after the key: read them once the spot and the dimmed thread are there, while the flash is on
    const hlBack = ((await waitFor(`(() => { const m = ${hlMarksNow}; return m && m.spot.length && m.dim.length && m.flash ? m : null; })()`, 3000)) ?? (await hlMarks())) as HlMarks;
    const hlInView = await b.eval(`(() => { const r = ${hlCode}?.querySelector('[data-content] > [data-stet-mark~="spot"]')?.getBoundingClientRect(); return r ? r.top >= 0 && r.bottom <= innerHeight : "no spot"; })()`);
    const hlCards = await waitFor(`(() => { const dim = [...document.querySelectorAll(".code-area .anno .thread-mini.dim")].map(e => +e.dataset.thread); return dim.length ? dim : null; })()`, 1000);
    await sleep(1300);
    const hlSettled = { marks: await hlMarks(), button: await b.eval(`!!document.querySelector(".thread-place .to-code")`) };
    await b.screenshot(join(OUT, "shots", "ui-check-thread-spot.png"));
    check(
      "a thread page: with the thread's lines scrolled away, its card offers ↩ to the code; gt brings them back framed with #N, flashing at first, and the thread at the same place is dimmed",
      /to the code/.test(hlButton ?? "") &&
        JSON.stringify(hlBack?.spot) === "[40,41,42,43]" && hlBack?.label === `#${hlA}@40` && (hlBack?.flash ?? 0) > 0 && [42, 43, 44, 45].every((n) => hlBack?.dim.includes(n)) &&
        hlInView === true && JSON.stringify(hlCards) === JSON.stringify([hlB]) && hlSettled.marks?.flash === 0 && !hlSettled.button,
      { hlButton, hlBack, hlInView, hlCards, hlSettled },
    );
    await sleep(3000);
    await b.eval(`document.querySelector('.code-area .anno .thread-mini[data-thread="${hlB}"]').scrollIntoView({ block: "center" }); true`);
    await sleep(300);
    const hlCard = await rect(`.code-area .anno .thread-mini[data-thread="${hlB}"]`);
    if (hlCard) await pointer([{ type: "pointerMove", x: hlCard.x, y: hlCard.y }]);
    await sleep(300);
    const hlHover = await hlMarks();
    await b.eval(`document.querySelector(".thread-place").scrollIntoView({ block: "center" }); true`);
    await sleep(300);
    const hlOwn = await rect(".thread-place");
    if (hlOwn) await pointer([{ type: "pointerMove", x: hlOwn.x, y: hlOwn.y }]);
    await sleep(300);
    const hlHoverOwn = await hlMarks();
    await pointer([{ type: "pointerMove", x: 5, y: 5 }]);
    await sleep(300);
    const hlLeft = await hlMarks();
    check(
      "pointing at a thread's card marks that thread the same way, without the flash; the thread's own card over its messages marks it too",
      JSON.stringify(hlHover?.spot) === "[42,43,44,45]" && hlHover?.label === `#${hlB}@42` && hlHover?.flash === 0 && [40, 41].every((n) => hlHover?.dim.includes(n)) &&
        JSON.stringify(hlHoverOwn?.spot) === "[40,41,42,43]" && hlHoverOwn?.label === `#${hlA}@40` &&
        hlLeft?.spot.length === 0 && hlLeft?.dim.length === 0 && !hlLeft?.label,
      { hlHover, hlHoverOwn, hlLeft },
    );

    // the same in rendered Markdown
    const hlMdA = hlOn("docs/spot.md", "7-9", "paragraphs 3 and 4?");
    const hlMdB = hlOn("docs/spot.md", "9-11", "paragraphs 4 and 5?");
    const hlMd = `document.querySelector(".code-area .md-view")`;
    const hlBlocksNow = `(() => { const v = ${hlMd}; if (!v) return null; const text = (s) => [...v.querySelectorAll(s)].map(e => e.textContent.trim()); return { spot: text(".md-thread-spot"), dim: text(".md-thread-dim"), flash: v.querySelectorAll(".md-thread-flash").length, label: [...v.querySelectorAll("[data-spot]")].map(e => e.dataset.spot + "@" + e.textContent.trim()) }; })()`;
    type HlBlocks = { spot: string[]; dim: string[]; flash: number; label: string[] } | null;
    const hlBlocks = () => b.eval(hlBlocksNow) as Promise<HlBlocks>;
    await b.eval(`location.hash = "#/thread/${hlMdA}"; true`);
    await waitFor(`${hlMd}?.querySelector(".md-thread-focus")`, 10000);
    await hlScope("whole file");
    await waitFor(`${hlMd}?.textContent.includes("Paragraph 40.") && !document.querySelector(".view-fade")`, 5000);
    await sleep(500);
    const hlMdScroller = await hlAway();
    const hlMdButton = await waitFor(`!!document.querySelector(".thread-place .to-code")`, 3000);
    const hlMdAway = await b.eval(`({ tops: [...document.querySelectorAll('.code-body [data-threads~="${hlMdA}"]')].map(e => Math.round(e.getBoundingClientRect().top)), page: document.scrollingElement.scrollTop, h: document.scrollingElement.scrollHeight, view: !!document.querySelector(".code-area .md-view"), paras: document.querySelectorAll(".code-area .md-view p").length })`);
    await keys("g", "t");
    const hlMdBack = ((await waitFor(`(() => { const m = ${hlBlocksNow}; return m && m.spot.length && m.dim.length && m.flash ? m : null; })()`, 3000)) ?? (await hlBlocks())) as HlBlocks;
    const hlMdInView = await b.eval(`(() => { const r = ${hlMd}?.querySelector(".md-thread-spot")?.getBoundingClientRect(); return r ? r.top >= 0 && r.bottom <= innerHeight : "no spot"; })()`);
    await sleep(4300);
    await b.eval(`document.querySelector('.code-area .md-threads .thread-mini[data-thread="${hlMdB}"]').scrollIntoView({ block: "center" }); true`);
    await sleep(300);
    const hlMdCard = await rect(`.code-area .md-threads .thread-mini[data-thread="${hlMdB}"]`);
    if (hlMdCard) await pointer([{ type: "pointerMove", x: hlMdCard.x, y: hlMdCard.y }]);
    await sleep(300);
    const hlMdHover = await hlBlocks();
    await pointer([{ type: "pointerMove", x: 5, y: 5 }]);
    check(
      "in rendered Markdown, gt marks the thread's blocks with #N and dims the other thread's, and pointing at that thread's card marks its blocks instead",
      !!hlMdButton && JSON.stringify(hlMdBack?.spot) === JSON.stringify(["Paragraph 3.", "Paragraph 4."]) && JSON.stringify(hlMdBack?.dim) === JSON.stringify(["Paragraph 5."]) &&
        JSON.stringify(hlMdBack?.label) === JSON.stringify([`#${hlMdA}@Paragraph 3.`]) && (hlMdBack?.flash ?? 0) > 0 && hlMdInView === true &&
        JSON.stringify(hlMdHover?.spot) === JSON.stringify(["Paragraph 4.", "Paragraph 5."]) && JSON.stringify(hlMdHover?.dim) === JSON.stringify(["Paragraph 3."]) &&
        JSON.stringify(hlMdHover?.label) === JSON.stringify([`#${hlMdB}@Paragraph 4.`]) && hlMdHover?.flash === 0,
      { hlMdButton, hlMdScroller, hlMdAway, hlMdBack, hlMdInView, hlMdHover },
    );

    // A step removed from a numbered list renumbers the steps after it in the source; rendered, they read as before.
    const stepsMd = (v: number) =>
      ["# Steps", "", ...(v === 1 ? ["Install the tool.", "Write the config.", "Run the check.", "Read the report.", "Fix what failed."] : ["Install the tool.", "Run the check.", "Read the report.", "Fix what failed."]).map((s, i) => `${i + 1}. ${s}`), ""].join("\n");
    writeFileSync(join(repo, "docs/steps.md"), stepsMd(1));
    run(repo, ["git", "add", "-A"]);
    const renumA = JSON.parse(run(repo, ["bun", CLI, "version", "create", "--label", "steps", "--json"])).version.number as number;
    writeFileSync(join(repo, "docs/steps.md"), stepsMd(2));
    run(repo, ["git", "add", "-A"]);
    const renumB = JSON.parse(run(repo, ["bun", CLI, "version", "create", "--label", "a step less", "--json"])).version.number as number;
    const smd = `document.querySelector('.md-view[data-file="docs/steps.md"]')`;
    // the list and each item: its first line, its first word, whether it is marked and has the bar
    const itemsIn = (cell: string) =>
      `[...${smd}.querySelectorAll('${cell} :is(ol, li:not(.md-gap))')].map(e => (e.dataset.start ?? "-") + " " + (e.tagName === "OL" ? "list" : e.textContent.trim().split(/\\s+/)[0]) + (e.matches(".md-changed, .md-removed") ? " marked" : "") + (getComputedStyle(e, "::before").content !== "none" ? " bar" : ""))`;
    await b.eval(`location.hash = "#/compare/${renumA}..${renumB}?file=docs/steps.md"; true`);
    await waitFor(`${smd}?.querySelector("[data-stop]")`, 10000);
    await b.eval(`[...document.querySelectorAll(".compare-head .btn")].find(x => x.textContent === "split")?.click(); true`);
    const renumSplit = await waitFor(`${smd}?.classList.contains("md-split") ? { old: ${itemsIn('.md-cell[data-side="old"]')}, new: ${itemsIn('.md-cell[data-side="new"]')} } : null`, 8000);
    await b.screenshot(join(OUT, "shots", "ui-check-markdown-renumbered.png"));
    await b.eval(`[...document.querySelectorAll(".compare-head .btn")].find(x => x.textContent === "unified").click(); true`);
    const renumOnce = await waitFor(`${smd}?.classList.contains("md-one") && ${smd}.querySelector("[data-stop]") ? { cells: [...${smd}.querySelectorAll(".md-cell")].map(c => c.dataset.side), items: ${itemsIn(".md-cell")} } : null`, 8000);
    await b.eval(`[...document.querySelectorAll(".compare-head .btn")].find(x => x.textContent === "split").click(); true`);
    check(
      "a step removed from a numbered list is marked, neither the steps renumbered after it nor the list around them are: in split and in unified view",
      JSON.stringify(renumSplit) === JSON.stringify({ old: ["3 list", "3 Install", "4 Write marked bar", "5 Run", "6 Read", "7 Fix"], new: ["3 list", "3 Install", "4 Run", "5 Read", "6 Fix"] }) &&
        JSON.stringify(renumOnce) === JSON.stringify({ cells: ["new", "new"], items: ["3 list", "3 Install", "- Write marked bar", "4 Run", "5 Read", "6 Fix"] }),
      { renumSplit, renumOnce },
    );

    // The same list numbered from 3: where a list starts is its first item's number, the one number that shows a change.
    writeFileSync(join(repo, "docs/steps.md"), stepsMd(2).replace(/^(\d+)\./gm, (_, n: string) => `${Number(n) + 2}.`));
    run(repo, ["git", "add", "-A"]);
    const renumC = JSON.parse(run(repo, ["bun", CLI, "version", "create", "--label", "from 3", "--json"])).version.number as number;
    // the list's start and each item: its first word, whether its number is marked, the number's colour and the title
    const numbersIn = (cell: string) =>
      `[...${smd}.querySelectorAll('${cell} :is(ol, li:not(.md-gap))')].map(e => e.tagName === "OL" ? "from " + (e.getAttribute("start") ?? 1) : e.textContent.trim().split(/\\s+/)[0] + (e.classList.contains("md-number") ? " number " + getComputedStyle(e, "::marker").color + (e.title ? " / " + e.title : "") : ""))`;
    await b.eval(`location.hash = "#/compare/${renumB}..${renumC}?file=docs/steps.md"; true`);
    const startSplit = (await waitFor(`${smd}?.classList.contains("md-split") && ${smd}.querySelector(".md-number") ? { old: ${numbersIn('.md-cell[data-side="old"]')}, new: ${numbersIn('.md-cell[data-side="new"]')}, plain: getComputedStyle(${smd}.querySelector('.md-cell[data-side="new"] li:not(.md-number)'), "::marker").color } : null`, 8000)) as { old: string[]; new: string[]; plain: string } | null;
    await b.screenshot(join(OUT, "shots", "ui-check-markdown-list-start.png"));
    await b.eval(`[...document.querySelectorAll(".compare-head .btn")].find(x => x.textContent === "unified").click(); true`);
    const startOnce = await waitFor(`${smd}?.classList.contains("md-one") && ${smd}.querySelector(".md-number") ? ${numbersIn(".md-cell")} : null`, 8000);
    await b.eval(`[...document.querySelectorAll(".compare-head .btn")].find(x => x.textContent === "split").click(); true`);
    const red = startSplit?.old[1]?.replace(/^Install number /, "");
    const green = startSplit?.new[1]?.replace(/^Install number (.*) \/ .*$/, "$1");
    check(
      "a numbered list that starts at another number marks its first number, red on the old side and green on the new one with the old start on hover; the numbers after it are not marked",
      !!startSplit &&
        JSON.stringify(startSplit.old) === JSON.stringify(["from 1", `Install number ${red}`, "Run", "Read", "Fix"]) &&
        JSON.stringify(startSplit.new) === JSON.stringify(["from 3", `Install number ${green} / the list started at 1`, "Run", "Read", "Fix"]) &&
        new Set([red, green, startSplit.plain]).size === 3 &&
        JSON.stringify(startOnce) === JSON.stringify(["from 3", `Install number ${green} / the list started at 1`, "Run", "Read", "Fix"]),
      { startSplit, startOnce },
    );

    await b.eval(`location.hash = "#/compare/${imgV - 1}..${imgV}"; true`);
    await waitFor(`[...document.querySelectorAll(".img-diff img")].length >= 5`, 10000);
    await sleep(800);
    await b.eval(`location.hash = "#/compare/1..${imgV}?file=app/Long.kt"; true`);
    await waitFor(`document.querySelectorAll(".codeview-host diffs-container").length >= 2 && /v1/.test(document.querySelector(".range-title")?.textContent ?? "")`, 10000);
    await sleep(1500);
    const drawn = await b.eval(`(() => { const v = window.__INSTANCE; const s = v.renderState; return { children: v.stickyContainer.children.length, window: s.lastIndex - s.firstIndex + 1, items: v.items.length, kids: [...v.stickyContainer.children].map(c => c.shadowRoot?.querySelector("[data-title]")?.textContent) }; })()`);
    check("after another range, only the files drawn for it stay on the page (a file left from the old range makes the scroll stick and jump)", drawn.children === drawn.window, drawn);

    // A jump below rendered Markdown with pictures, on a page just loaded, with pictures and texts slow to come: they
    // are laid out after the cross-fade, and the line jumped to stays where the fade showed it.
    mkdirSync(join(repo, "docs/settle"), { recursive: true });
    mkdirSync(join(repo, "res/settle"), { recursive: true });
    const settleFiles = (v: number) => {
      for (let n = 1; n <= 6; n++) {
        writeFileSync(join(repo, `res/settle/a${n}.png`), pngCard(800, 500, { bar: { y: 0, h: 40 + v * 10, color: [40 * n, 90, 200, 255] } }));
        writeFileSync(join(repo, `res/settle/b${n}.png`), pngCard(600, 700, { bar: { y: 0, h: 40 + v * 10, color: [200, 40 * n, 90, 255] } }));
        writeFileSync(join(repo, `docs/settle/p${n}.md`), [`# Page ${n}`, "", `Intro v${v}.`, "", `![a](../../res/settle/a${n}.png)`, "", "Some text ".repeat(40), "", `![b](../../res/settle/b${n}.png)`, "", `Outro v${v}.`, ""].join("\n"));
      }
      writeFileSync(join(repo, "res/settle/tall.png"), pngCard(500, 900, { bar: { y: 0, h: 60 + v, color: [0, 120, 60, 255] } }));
      writeFileSync(join(repo, "docs/settle/short.md"), `# Short v${v}\n\n![tall](../../res/settle/tall.png)\n`);
      const changed: Record<number, string> = v === 1 ? {} : { 3: "val s3 = THREE", 20: "val s20 = TWENTY", 150: "val s150 = TARGET" };
      writeFileSync(join(repo, "docs/settle/zcode.kt"), Array.from({ length: 300 }, (_, i) => changed[i + 1] ?? `val s${i + 1} = ${i + 1}`).join("\n") + "\n");
      writeFileSync(join(repo, "docs/settle/zz.md"), `# End v${v}\n\n` + "Last words.\n\n".repeat(80));
    };
    settleFiles(1);
    run(repo, ["git", "add", "-A"]);
    const settleA = JSON.parse(run(repo, ["bun", CLI, "version", "create", "--label", "pictures", "--json"])).version.number as number;
    settleFiles(2);
    run(repo, ["git", "add", "-A"]);
    const settleB = JSON.parse(run(repo, ["bun", CLI, "version", "create", "--label", "other pictures", "--json"])).version.number as number;
    let heldBack = 0;
    const slowly = b.on((method, params) => {
      if (method !== "network.beforeRequestSent" || !params.isBlocked) return;
      // 300 to 900 ms, in an order that does not repeat itself soon
      const ms = 300 + ((heldBack++ * 137) % 600);
      setTimeout(() => void b.send("network.continueRequest", { request: params.request.request }).catch(() => null), ms);
    });
    await b.send("session.subscribe", { events: ["network.beforeRequestSent"] });
    const { intercept } = await b.send("network.addIntercept", { phases: ["beforeRequestSent"], urlPatterns: ["/api/raw", "/api/blob"].map((pathname) => ({ type: "pattern", pathname })) });
    await b.send("network.setCacheBehavior", { cacheBehavior: "bypass" });
    // where the target is each frame, read by an observer made in that frame: it runs after pierre's and the page's
    // own, so it sees what is painted
    const recorder = `window.__steady = (target) => { const rec = window.__srec = { f: [], done: false }; const t0 = performance.now(); const one = () => { const o = document.querySelector(".view-fade"); let r = null; try { r = target(); } catch {} rec.f.push([Math.round(performance.now() - t0), !!o, r ? Math.round(r.getBoundingClientRect().top * 10) / 10 : null]); }; const f = () => { const ro = new ResizeObserver(() => { ro.disconnect(); one(); }); ro.observe(document.body); if (performance.now() - t0 < 4000) requestAnimationFrame(f); else rec.done = true; }; requestAnimationFrame(f); return true; }; true`;
    const settleIn = (path: string) => `[...document.querySelectorAll(".codeview-host diffs-container")].find(x => x.shadowRoot?.querySelector("[data-title]")?.textContent === ${JSON.stringify(path)})`;
    const settleRow = (line: number) => `() => [...(${settleIn("docs/settle/zcode.kt")}?.shadowRoot.querySelectorAll('[data-content] > [data-line="${line}"]') ?? [])].pop()`;
    const stillAfterFade = async (act: () => Promise<unknown>, target: string) => {
      await b.navigate("about:blank");
      await b.navigate(`${url.split("#")[0]}#/compare/${settleA}..${settleB}`);
      await waitFor(`document.querySelector(".codeview-host diffs-container")`, 10000);
      await b.eval(recorder);
      await b.eval(`__steady(${target})`);
      await act();
      await waitFor(`__srec.done`, 8000);
      const f = (await b.eval(`__srec.f`)) as [number, boolean, number | null][];
      const end = f.findIndex((x, i) => i > 0 && !x[1] && f[i - 1]![1]);
      const after = end < 0 ? [] : f.filter((x) => x[0] >= f[end]![0] && x[0] <= f[end]![0] + 2000);
      const tops = after.map((x) => x[2]);
      const found = tops.length > 30 && tops.every((t) => t !== null);
      const moved = found ? Math.max(...(tops as number[])) - Math.min(...(tops as number[])) : null;
      return { faded: end >= 0, found, moved: moved === null ? null : Math.round(moved * 10) / 10, at: tops[0] ?? null };
    };
    const settleJumps = {
      line3: await stillAfterFade(() => b.eval(`location.hash = "#/compare/${settleA}..${settleB}?file=docs%2Fsettle%2Fzcode.kt&line=3"; true`), settleRow(3)),
      line20: await stillAfterFade(() => b.eval(`location.hash = "#/compare/${settleA}..${settleB}?file=docs%2Fsettle%2Fzcode.kt&line=20"; true`), settleRow(20)),
      line150: await stillAfterFade(() => b.eval(`location.hash = "#/compare/${settleA}..${settleB}?file=docs%2Fsettle%2Fzcode.kt&line=150"; true`), settleRow(150)),
      file: await stillAfterFade(async () => {
        await b.eval(`[...document.querySelectorAll(".side-tabs button")].find(x => x.textContent.startsWith("Files")).click(); true`);
        await b.eval(`[...document.querySelectorAll(".file-row")].find(r => r.querySelector(".file-name")?.textContent === "p6.md").querySelector(".file-link").click(); true`);
      }, `() => ${settleIn("docs/settle/p6.md")}`),
    };
    await b.send("network.removeIntercept", { intercept });
    await b.send("network.setCacheBehavior", { cacheBehavior: "default" });
    await b.send("session.unsubscribe", { events: ["network.beforeRequestSent"] });
    slowly();
    await b.eval(csp);
    check(
      "a jump below rendered Markdown with pictures that come slowly (a line link, a file in Files) does not move once the fade is over",
      heldBack > 0 && Object.values(settleJumps).every((j) => j.faded && j.found && j.moved !== null && j.moved <= 2),
      { heldBack, ...settleJumps },
    );

    await b.eval(`location.hash = "#/compare/base..${imgV}"; true`);
    await waitFor(`document.querySelector(".gitchip")`, 8000);
    const chipBefore = await b.eval(`document.querySelector(".gitchip")?.textContent`);
    writeFileSync(join(repo, "app/Long.kt"), readFileSync(join(repo, "app/Long.kt"), "utf8") + "// not staged\n");
    writeFileSync(join(repo, "src/Notes.kt"), "val notes = 1\n");
    const chipAfter = await waitFor(`(() => { const t = document.querySelector(".gitchip")?.textContent ?? ""; return /2 not in review/.test(t) ? t : null; })()`, 8000);
    await b.eval(`[...document.querySelectorAll(".side-tabs button")].find(x => x.textContent.startsWith("Files")).click(); true`);
    const fileMark = await waitFor(`(() => { const row = [...document.querySelectorAll(".file-row")].find(r => r.textContent.includes("Long.kt")); const m = row?.querySelector(".gmark"); return m ? { text: m.textContent, warn: m.classList.contains("gmark-warn") } : null; })()`, 5000);

    check(
      "the header says where the branch is in git (here: on no remote, a staged review) and counts what is outside the review; a changed file is marked in Files",
      /not pushed/.test(chipBefore ?? "") && !!chipAfter && fileMark?.text === "partly staged" && fileMark.warn,
      { chipBefore, chipAfter, fileMark },
    );

    await click(".gitchip");
    const panel = await waitFor(`(() => { const p = document.querySelector(".git-panel"); return p ? [...p.querySelectorAll("h4")].map(h => h.textContent) : null; })()`, 3000);
    await b.screenshot(join(OUT, "shots", "ui-check-git-panel.png"));
    await keys(KEY.Escape);
    const panelClosed = await waitFor(`!document.querySelector(".git-panel")`, 2000);
    check("a click on it lists the files by state, and says which are not in the review; Esc closes it", !!panel?.some((h: string) => h.startsWith("Not staged: not in this review")) && !!panel?.some((h: string) => h.startsWith("New, not in git")) && !!panelClosed, { panel, panelClosed });

    run(repo, ["git", "add", "src/Notes.kt"]);
    const moved = await waitFor(`document.querySelector("header .refresh.moved")?.textContent`, 8000);
    const hashBefore = await b.eval("location.hash");
    await keys("R");
    const settled = await waitFor(`!document.querySelector("header .refresh.moved")`, 8000);
    check("when the agent edits “now” without a version, the header says so (↻ N files changed) and R re-reads it", /1 file changed/.test(moved ?? "") && !!settled && (await b.eval("location.hash")) === hashBefore, { moved, settled });

    await b.viewport(1280, 800);
    await b.eval(`location.hash = "#/compare/${settleB}..now"; true`);
    const fromNow = await waitFor(
      `(() => { const f = document.querySelector(".vstep.from"); const t = document.querySelector(".vstep.to"); if (!f || t?.querySelector(".vlabel")?.textContent !== "now") return null; const strip = document.querySelector(".vstrip").getBoundingClientRect(); const own = f.querySelector(".vown")?.getBoundingClientRect(); return { from: f.querySelector(".vlabel").textContent, fromSub: f.querySelector(".vsub").textContent, toSub: t.querySelector(".vsub").textContent, own: f.querySelector(".vown")?.textContent ?? null, owns: document.querySelectorAll(".vown").length, ownInStrip: !!own && own.left >= strip.left - 1 && own.right <= strip.right + 1 && own.bottom <= strip.bottom + 1, pageW: document.documentElement.scrollWidth, winW: innerWidth }; })()`,
      8000,
    );
    await waitFor(`!document.querySelector(".view-fade")`, 2000);
    await b.screenshot(join(OUT, "shots", "ui-check-strip-from.png"));
    await click(".vstep.from .vown");
    const ownRange = await waitFor(`location.hash === "#/compare/${settleA}..${settleB}" ? document.querySelector(".range-title")?.textContent ?? "" : null`, 5000);
    check(
      "on a range from a version to now each card says what its count is against (the version before it; now: the version), and “what changed in” on the “from” card opens that version's own changes",
      fromNow?.from === `v${settleB}` && new RegExp(`^\\d+ files? vs v${settleA}$`).test(fromNow.fromSub) && fromNow.toSub === `1 file vs v${settleB}` && fromNow.own === `what changed in v${settleB}` &&
        fromNow.owns === 1 && fromNow.ownInStrip && fromNow.pageW <= fromNow.winW && (ownRange?.startsWith(`What changed in v${settleB}`) ?? false),
      { fromNow, ownRange },
    );
    await b.viewport(1400, 900);
    await b.eval(`location.hash = ${JSON.stringify(hashBefore)}; true`);

    server.kill("SIGTERM");
    await server.exited;
    const offline = await waitFor(`document.querySelector("header .offline")?.textContent`, 10000);
    server = serve();
    const reconnected = await waitFor(`!document.querySelector("header .offline") && document.querySelector(".gitchip")`, 20000);
    check("when the server goes away the header says so, and the page picks it up again when it comes back on its port", /offline/.test(offline ?? "") && !!reconnected, { offline, reconnected });

    // File references in an agent's reply: one file's lines, and a name two files have.
    writeFileSync(join(repo, "src/Legacy.kt"), ["package demo", "", "fun legacy() = 1", "", "fun legacyToo() = 1"].join("\n") + "\n");
    run(repo, ["git", "add", "-A"]);
    run(repo, ["bun", CLI, "version", "create", "--label", "legacy before deletion", "--json"]);
    for (const dir of ["a", "b"]) {
      mkdirSync(join(repo, `src/${dir}`), { recursive: true });
      writeFileSync(join(repo, `src/${dir}/Twin.kt`), `val twin = "${dir}"\nval two = 2\n`);
    }
    rmSync(join(repo, "src/Legacy.kt"));
    run(repo, ["git", "add", "-A"]);
    const twinsV = JSON.parse(run(repo, ["bun", CLI, "version", "create", "--label", "twins", "--json"])).version.number as number;
    const refThread = JSON.parse(run(repo, ["bun", CLI, "comment", "add", "--file", "src/Zbig.kt", "--range", "14-14", "--at", String(twinsV), "--body", "Where is the note?", "--as", "reviewer", "--json"])).id as number;
    run(repo, ["bun", CLI, "reply", String(refThread), "--intent", "fixed", "--body", "Done in place: a two-line comment above line14 (Zbig.kt:14-15), and the same in Twin.kt:2. The old copy in Legacy.kt:3 is gone.", "--json"]);
    const beforeRefs = (await b.eval("location.hash")) as string;
    await b.eval(`location.hash = "#/thread/${refThread}"; true`);
    const refLink = `[...document.querySelectorAll(".thread-msgs .fref a")].find(a => a.textContent === "Zbig.kt:14-15")`;
    await waitFor(`${refLink} && !document.querySelector(".view-fade")`, 10000);
    await b.eval(`${refLink}.scrollIntoView({ block: "center", behavior: "instant" }); true`);
    await sleep(200);
    const refAt = await b.eval(`(() => { const r = ${refLink}?.getBoundingClientRect(); return r ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null; })()`);
    if (refAt) await pointer([{ type: "pointerMove", x: refAt.x, y: refAt.y }]);
    const refCard = await waitFor(`(() => { const c = ${refLink}?.parentElement.querySelector(".tref-card"); return c && getComputedStyle(c).display !== "none" ? c.textContent : null; })()`, 3000);
    check("a reply's Zbig.kt:14-15 is a link whose card gives the file's path and the lines", refCard?.includes("src/Zbig.kt · lines 14–15") ?? false, { refAt, refCard });
    if (refAt) await pointer([{ type: "pointerDown", button: 0 }, { type: "pointerUp", button: 0 }]);
    const peekShadow = `document.querySelector(".thread-code .peek diffs-container")?.shadowRoot`;
    const refMarked = await waitFor(`(() => { const lines = [...(${peekShadow}?.querySelectorAll('[data-content] > [data-stet-mark~="linked"]') ?? [])].map(e => +e.getAttribute("data-line")); return lines.length ? lines : null; })()`, 8000);
    const inView = await b.eval(`(() => { const host = document.querySelector(".thread-code .peek .code-host"); const el = [...(${peekShadow}?.querySelectorAll('[data-content] > [data-line="14"]') ?? [])].pop(); if (!host || !el) return null; const h = host.getBoundingClientRect(); const r = el.getBoundingClientRect(); return r.top >= h.top && r.bottom <= h.bottom; })()`);
    const refHead = await b.eval(`document.querySelector(".thread-code .peek .peek-head")?.textContent ?? null`);
    await b.screenshot(join(OUT, "shots", "ui-check-file-ref.png"));
    check(
      "a click opens the file over the thread's code at the reply's code, lines 14–15 marked and in view; the conversation stays",
      JSON.stringify(refMarked) === "[14,15]" && inView === true && (refHead?.includes("as in the agent's reply") ?? false) && (await b.eval(`!!document.querySelector(".thread-msgs .fref")`)) === true,
      { refMarked, inView, refHead },
    );
    await b.eval(`document.activeElement?.blur(); true`);
    await keys(KEY.Escape);
    const backHere = await waitFor(`!document.querySelector(".thread-code .peek") && document.querySelector(".thread-code .code-area diffs-container") ? location.hash : null`, 3000);
    check("Esc closes it: back to the thread's code, on the same thread", backHere === `#/thread/${refThread}`, backHere);

    const linked = `(() => { const lines = [...(${peekShadow}?.querySelectorAll('[data-content] > [data-stet-mark~="linked"]') ?? [])].map(e => +e.getAttribute("data-line")); return lines.length ? lines : null; })()`;
    const peekGone = `!document.querySelector(".thread-code .peek") && document.querySelector(".thread-code .code-area diffs-container") ? location.hash : null`;
    await b.eval(`${refLink}.click(); true`);
    await waitFor(linked, 8000);
    const entries = await b.eval("history.length");
    await b.traverse(-1);
    const backClosed = await waitFor(peekGone, 3000);
    await waitFor(`!document.querySelector(".view-fade")`, 3000);
    await b.screenshot(join(OUT, "shots", "ui-check-file-ref-back.png"));
    await b.traverse(1);
    const forwardOpened = await waitFor(linked, 5000);
    await b.eval(`document.activeElement?.blur(); true`);
    await keys(KEY.Escape);
    const escClosed = await waitFor(peekGone, 3000);
    const afterEsc = await b.eval(`({ entries: history.length, onPreview: history.state?.stetPeek ?? 0 })`);
    await b.traverse(-1);
    const pageBack = await waitFor(`location.hash === ${JSON.stringify(beforeRefs)} ? location.hash : null`, 5000);
    await b.traverse(1);
    await waitFor(`location.hash === "#/thread/${refThread}" && ${refLink} && !document.querySelector(".view-fade")`, 10000);
    check(
      "the browser's Back closes the file a link opened, back to the thread's code, and Forward opens it again; Esc leaves no entry of it behind, so Back then leaves the thread's page",
      backClosed === `#/thread/${refThread}` && JSON.stringify(forwardOpened) === "[14,15]" && escClosed === backClosed && afterEsc?.entries === entries && afterEsc.onPreview === 0 && pageBack === beforeRefs,
      { entries, backClosed, forwardOpened, escClosed, afterEsc, pageBack, beforeRefs },
    );

    // Returning from a different page must keep the preview's own history entry closable in one step.
    await b.eval(`${refLink}.click(); true`);
    await waitFor(linked, 8000);
    await b.eval(`document.querySelector('nav a[href*="/compare/"]').click(); true`);
    await waitFor(`location.hash.startsWith("#/compare/") && !!document.querySelector(".codeview-host diffs-container")`, 10000);
    await b.traverse(-1);
    const returnedPreview = await waitFor(linked, 8000);
    await b.eval(`document.activeElement?.blur(); true`);
    await keys(KEY.Escape);
    const returnedClosed = await waitFor(peekGone, 3000);
    const returnedState = await b.eval(`history.state?.stetPeek ?? 0`);
    await b.traverse(-1);
    const returnedBack = await waitFor(`location.hash === ${JSON.stringify(beforeRefs)} ? location.hash : null`, 5000);
    check(
      "after Changes and Back restore a file preview, one Esc closes it and the next Back leaves the thread's page",
      JSON.stringify(returnedPreview) === "[14,15]" && returnedClosed === `#/thread/${refThread}` && returnedState === 0 && returnedBack === beforeRefs,
      { returnedPreview, returnedClosed, returnedState, returnedBack },
    );
    await b.traverse(1);
    await waitFor(`location.hash === "#/thread/${refThread}" && ${refLink} && !document.querySelector(".view-fade")`, 10000);

    // the link a little above the bottom of what the conversation shows: its card has no room below
    const lowered = await b.eval(`(() => {
      const a = ${refLink};
      const msgs = document.querySelector(".thread-msgs");
      const conv = msgs.querySelector(".conversation");
      const room = () => Math.min(innerHeight, msgs.getBoundingClientRect().bottom);
      for (let i = 0; i < 4; i++) {
        const gap = room() - 30 - a.getBoundingClientRect().bottom;
        if (Math.abs(gap) < 2) break;
        if (gap > 0) conv.style.paddingTop = (parseFloat(conv.style.paddingTop || "0") + gap) + "px";
        else msgs.scrollTop -= gap;
      }
      return Math.round(room() - a.getBoundingClientRect().bottom);
    })()`);
    await pointer([{ type: "pointerMove", x: 5, y: 5 }]);
    const lowAt = await b.eval(`(() => { const r = ${refLink}.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
    await pointer([{ type: "pointerMove", x: lowAt.x, y: lowAt.y }]);
    const placed = await waitFor(`(() => {
      const a = ${refLink};
      const c = a?.parentElement.querySelector(".tref-card");
      if (!c || getComputedStyle(c).display === "none") return null;
      const m = document.querySelector(".thread-msgs").getBoundingClientRect();
      const r = c.getBoundingClientRect();
      const l = a.getBoundingClientRect();
      return { above: r.bottom <= l.top + 1, inside: r.top >= Math.max(0, m.top) - 1 && r.bottom <= Math.min(innerHeight, m.bottom) + 1 && r.left >= -1 && r.right <= innerWidth + 1 };
    })()`, 3000);
    await b.screenshot(join(OUT, "shots", "ui-check-file-ref-card-up.png"));
    check("a link near the bottom of the conversation opens its card above it, inside the window", lowered !== null && lowered < 60 && placed?.above === true && placed.inside === true, { lowered, placed });
    await b.eval(`document.querySelector(".thread-msgs .conversation").style.paddingTop = ""; true`);
    await pointer([{ type: "pointerMove", x: 5, y: 5 }]);

    const goneLink = `[...document.querySelectorAll(".thread-msgs .fref a")].find(a => a.textContent === "Legacy.kt:3")`;
    const goneCard = await b.eval(`${goneLink}?.parentElement.querySelector(".tref-card")?.textContent ?? null`);
    await b.eval(`${goneLink}.click(); true`);
    const goneMarked = await waitFor(linked, 8000);
    const goneHead = await b.eval(`document.querySelector(".thread-code .peek .peek-head")?.textContent ?? null`);
    const goneText = await b.eval(`[...(${peekShadow}?.querySelectorAll('[data-content] > [data-line="3"]') ?? [])].pop()?.textContent ?? null`);
    const goneLatest = await b.eval(`!!document.querySelector(".thread-code .peek .peek-latest")`);
    await waitFor(`!document.querySelector(".view-fade")`, 3000);
    await b.screenshot(join(OUT, "shots", "ui-check-file-ref-deleted.png"));
    check(
      "a file the branch deletes is a link: it opens as it last was, in the last version that has it, line 3 marked, and says the branch deletes it",
      (goneCard?.includes("the branch deletes this file") ?? false) && JSON.stringify(goneMarked) === "[3]" && (goneText?.includes("legacy") ?? false) &&
        /the last version that has it/.test(goneHead ?? "") && /the branch deletes this file/.test(goneHead ?? "") && goneLatest === false,
      { goneCard, goneMarked, goneText, goneHead, goneLatest },
    );
    await b.eval(`document.activeElement?.blur(); true`);
    await keys(KEY.Escape);
    await waitFor(peekGone, 3000);
    const goneHref = await b.eval(`${goneLink}.getAttribute("href")`);
    const refContext = b.context;
    const goneTab = await b.send("browsingContext.create", { type: "tab" });
    try {
      b.context = goneTab.context;
      await b.send("browsingContext.activate", { context: goneTab.context });
      await b.navigate(new URL(goneHref, url).href);
      const goneInTab = await waitFor(`(() => {
        const containers = [...document.querySelectorAll("diffs-container"), ...document.querySelectorAll("code-view")].flatMap(el => [el, ...(el.shadowRoot?.querySelectorAll("diffs-container") ?? [])]);
        const lines = containers.flatMap(el => [...(el.shadowRoot?.querySelectorAll('[data-content] > [data-line="3"]') ?? [])]);
        const line = lines.find(el => el.textContent.includes("fun legacy() = 1"));
        return line ? { text: line.textContent, marked: (line.getAttribute("data-stet-mark") ?? "").split(" ").includes("linked"), hash: location.hash } : null;
      })()`, 10000);
      check(
        "a deleted file's link opened in a new tab shows the last existing code, including changes after base, at the marked line",
        !!goneInTab && goneInTab.marked === true,
        { goneHref, goneInTab },
      );
    } finally {
      b.context = refContext;
      await b.send("browsingContext.close", { context: goneTab.context });
    }
    await b.eval(`[...document.querySelectorAll(".thread-msgs .fref a")].find(a => a.textContent === "Twin.kt:2").click(); true`);
    const twinPick = await waitFor(`(() => { const p = document.querySelector(".picker"); return p && document.activeElement === p.querySelector("input") ? { q: p.querySelector("input").value, rows: [...p.querySelectorAll("li")].map(l => l.textContent) } : null; })()`, 3000);
    check("a name two files have opens the file finder with the name typed in, listing both", twinPick?.q === "Twin.kt" && twinPick.rows.length === 2, twinPick);
    await keys(KEY.Escape);
    await waitFor(`!document.querySelector(".picker")`, 2000);
    await keys(" ", "f", "f");
    const finder = await waitFor(`document.activeElement?.closest(".picker") ? document.querySelector(".picker input").placeholder : null`, 3000);
    await keys(..."Twin".split(""));
    const typed = await waitFor(`document.querySelector(".picker li.on .file-name")?.textContent === "Twin.kt" ? document.querySelector(".picker li.on").textContent : null`, 3000);
    await keys(KEY.Enter);
    const finderHash = await waitFor(`location.hash.startsWith("#/compare/") ? location.hash : null`, 5000);
    check("Space f f on a thread's page opens the file finder; a pick opens the file on the Changes page", (finder?.includes("branch's diff") ?? false) && /file=src%2F[ab]%2FTwin.kt/.test(finderHash ?? ""), { finder, typed, finderHash });
    // the checks below click the Changes page's side tabs
    await b.eval(`location.hash = ${JSON.stringify(beforeRefs)}; true`);
    await waitFor(`!!document.querySelector(".codeview-host diffs-container") && !document.querySelector(".view-fade")`, 10000);

    // A second review, on a branch in its own worktree, whose only thread is resolved.
    const sideDir = realpathSync(mkdtempSync(join(tmpdir(), "stet-ui-side-")));
    try {
      run(repo, ["git", "worktree", "add", "-q", "-b", "side", sideDir, "HEAD"]);
      writeFileSync(join(sideDir, "side.txt"), "one\ntwo\n");
      const sideReview = JSON.parse(run(sideDir, ["bun", CLI, "init", "--base", "main", "--json"])).review.id as number;
      run(sideDir, ["bun", CLI, "version", "create", "--json"]);
      const sideThread = JSON.parse(run(sideDir, ["bun", CLI, "comment", "add", "--file", "side.txt", "--range", "1-1", "--at", "1", "--body", "one?", "--as", "reviewer", "--json"])).id as number;
      run(sideDir, ["bun", CLI, "resolve", String(sideThread), "--as", "reviewer", "--json"]);
      const mainReview = Number(await b.eval(`sessionStorage.getItem("stet.review")`));
      const mainOpen = (JSON.parse(run(repo, ["bun", CLI, "threads", "list", "--status", "open", "--json"])) as unknown[]).length;
      const tabOn = () => b.eval(`document.querySelector(".side-tabs button.on")?.textContent ?? null`) as Promise<string | null>;
      const landed = (tab: string) => waitFor(`document.querySelector(".side-tabs button.on")?.textContent.startsWith(${JSON.stringify(tab)}) && !!document.querySelector(".codeview-host diffs-container")`, 10000);
      const pick = async (id: number) => {
        await b.eval(`(() => { const s = document.querySelector("header.top select"); s.value = "${id}"; s.dispatchEvent(new Event("change")); return true; })()`);
        await waitFor(`sessionStorage.getItem("stet.review") === "${id}"`, 5000);
      };
      await b.eval(`[...document.querySelectorAll(".side-tabs button")].find(x => x.textContent.startsWith("Threads")).click(); true`);
      await b.navigate("about:blank");
      await b.navigate(`${url.split("#")[0]}#/?review=${mainReview}`);
      await waitFor(`document.querySelector("header.top select")`, 15000);
      await landed("Threads");
      const onMain = await tabOn();
      await pick(sideReview);
      await landed("Files");
      const onSide = await tabOn();
      await pick(mainReview);
      await landed("Threads");
      const backOnMain = await tabOn();
      const mainRange = (await b.eval(`location.hash`)) as string;
      await b.eval(`document.activeElement?.blur(); true`);
      await keys("[", "v");
      await waitFor(`location.hash !== ${JSON.stringify(mainRange)} && !!document.querySelector(".codeview-host diffs-container") && !document.querySelector(".view-fade")`, 10000);
      const rangePicked = { from: mainRange, to: await b.eval(`location.hash`), tab: await tabOn(), kept: await b.eval(`localStorage.getItem("stet.sideTab")`) };
      await b.navigate("about:blank");
      await b.navigate(`${url.split("#")[0]}#/?review=${mainReview}`);
      await waitFor(`document.querySelector("header.top select")`, 15000);
      await landed("Threads");
      const reloaded = await tabOn();
      check(
        "a change of the version range keeps the side panel on Threads and leaves the remembered tab alone, so a reload opens on Threads too",
        rangePicked.to !== rangePicked.from && /^Threads/.test(rangePicked.tab ?? "") && rangePicked.kept === "threads" && /^Threads/.test(reloaded ?? ""),
        { rangePicked, reloaded },
      );
      await b.navigate("about:blank");
      await b.navigate(`${url.split("#")[0]}#/?review=${sideReview}`);
      await waitFor(`document.querySelector("header.top select")`, 15000);
      await landed("Files");
      const sideLoaded = { tab: await tabOn(), review: await b.eval(`sessionStorage.getItem("stet.review")`), kept: await b.eval(`localStorage.getItem("stet.sideTab")`) };
      await b.screenshot(join(OUT, "shots", "ui-check-files-landing.png"));
      check(
        "the side panel lands on Files for a review whose threads are all resolved: on load and on a switch in the header; a review with open threads opens on Threads again",
        mainOpen > 0 && /^Threads/.test(onMain ?? "") && /^Files/.test(onSide ?? "") && /^Threads/.test(backOnMain ?? "") &&
          /^Files/.test(sideLoaded.tab ?? "") && sideLoaded.review === String(sideReview) && sideLoaded.kept === "threads",
        { mainReview, sideReview, mainOpen, onMain, onSide, backOnMain, sideLoaded },
      );

      const asideW = () => b.eval(`Math.round(document.querySelector("aside").getBoundingClientRect().width)`) as Promise<number>;
      const split = (await b.eval(`localStorage.getItem("stet.diffStyle") ?? "split"`)) === "split";
      const widths = [1280, 1920, 2560];
      const atWidths = async (page: "compare" | "thread") => {
        const out: { window: number; side: number; ceiling: number; clipped: boolean | null }[] = [];
        for (const w of widths) {
          await b.viewport(w, 900);
          await sleep(300);
          const clipped = await b.eval(`(() => { const n = [...document.querySelectorAll(".file-row .file-name")].find(e => e.textContent.startsWith("Way")); return n ? n.scrollWidth > n.clientWidth : null; })()`);
          out.push({ window: w, side: await asideW(), ceiling: sideCeiling({ window: w, page, split }), clipped });
        }
        return out;
      };
      const short = await atWidths("compare");
      await b.screenshot(join(OUT, "shots", "ui-check-side-short.png"));
      check(
        "a side panel of short file names takes the narrow floor, under its ceiling, at 1280, 1920 and 2560 px",
        short.every((s) => s.side === SIDE_FLOOR && s.side < s.ceiling),
        short,
      );
      mkdirSync(join(sideDir, "docs"), { recursive: true });
      writeFileSync(join(sideDir, "docs", `Way${"ALongerNameThanAnyPanelShows".repeat(4)}.md`), "a long name\n");
      run(sideDir, ["git", "add", "-A"]);
      run(sideDir, ["bun", CLI, "version", "create", "--json"]);
      await b.eval(`location.hash = "#/compare/base..2"; true`);
      await waitFor(`[...document.querySelectorAll(".file-row .file-name")].some(e => e.textContent.startsWith("Way")) && !document.querySelector(".view-fade")`, 10000);
      const long = await atWidths("compare");
      await b.screenshot(join(OUT, "shots", "ui-check-side-long.png"));
      await b.eval(`location.hash = "#/thread/${sideThread}"; true`);
      await waitFor(`document.querySelector(".detail-head .tid")?.textContent === "#${sideThread}"`, 8000);
      await b.eval(`[...document.querySelectorAll(".side-tabs button")].find(x => x.textContent.startsWith("Files")).click(); true`);
      await waitFor(`[...document.querySelectorAll(".file-row .file-name")].some(e => e.textContent.startsWith("Way"))`, 5000);
      const longThread = await atWidths("thread");
      check(
        "a long file name widens the panel up to its ceiling and no further: 30% of the window or less to leave the diff two code columns, a quarter on a thread's page",
        long.every((s) => s.side === s.ceiling && s.clipped === true) && longThread.every((s) => s.side === s.ceiling && s.clipped === true) &&
          long[1]!.side > short[1]!.side && longThread[1]!.side < long[1]!.side && long[2]!.side === Math.round(2560 * 0.3),
        { long, longThread },
      );
      await b.eval(`location.hash = "#/compare/base..2"; true`);
      await waitFor(`!!document.querySelector(".codeview-host diffs-container") && !document.querySelector(".view-fade")`, 10000);
      await b.viewport(1920, 900);
      await sleep(300);
      const auto1920 = await asideW();
      const dragGrip = await rect(".side-splitter");
      if (dragGrip) await pointer([{ type: "pointerMove", x: dragGrip.x, y: dragGrip.y }, { type: "pointerDown", button: 0 }, { type: "pointerMove", x: dragGrip.x - 100, y: dragGrip.y, duration: 150 }, { type: "pointerUp", button: 0 }]);
      await sleep(300);
      const dragged = await asideW();
      await b.eval(`[...document.querySelectorAll(".side-tabs button")].find(x => x.textContent.startsWith("Threads")).click(); true`);
      await sleep(300);
      const draggedThreads = await asideW();
      await b.eval(`[...document.querySelectorAll(".side-tabs button")].find(x => x.textContent.startsWith("Files")).click(); true`);
      await b.navigate("about:blank");
      await b.navigate(`${url.split("#")[0]}#/compare/base..2?review=${sideReview}`);
      await waitFor(`!!document.querySelector(".codeview-host diffs-container") && !document.querySelector(".view-fade")`, 15000);
      await b.viewport(2560, 900);
      await sleep(300);
      const draggedWide = await asideW();
      await b.eval(`document.querySelector(".side-splitter").dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); true`);
      await sleep(300);
      const reset = { side: await asideW(), ceiling: sideCeiling({ window: 2560, page: "compare", split }), stored: await b.eval(`localStorage.getItem("stet.w.side.compare") !== null`) };
      check(
        "a width dragged with the splitter stays over a change of tab, a reload and a wider window; a double click gives the width from the rows back",
        auto1920 === long[1]!.side && Math.abs(dragged - (auto1920 - 100)) <= 4 && draggedThreads === dragged && draggedWide === dragged && reset.side === reset.ceiling && reset.stored === false,
        { auto1920, dragged, draggedThreads, draggedWide, reset },
      );
    } finally {
      rmSync(sideDir, { recursive: true, force: true });
    }

    // Each SSE tab used to consume an HTTP/1.1 connection: the sixth could hang on its diff and the next stay white.
    const original = b.context;
    const tabs: string[] = [];
    const preload = await b.send("script.addPreloadScript", { functionDeclaration: `() => {
      window.__liveSockets = [];
      const Socket = WebSocket;
      window.WebSocket = class extends Socket {
        constructor(...args) { super(...args); window.__liveSockets.push(this); }
      };
    }` });
    try {
      for (let i = 0; i < 8; i++) {
        const tab = await b.send("browsingContext.create", { type: "tab" });
        tabs.push(tab.context);
        b.context = tab.context;
        await b.send("browsingContext.navigate", { context: b.context, url, wait: "none" });
        const loaded = await waitFor(`document.querySelector(".codeview-host diffs-container")?.shadowRoot?.querySelector("[data-column-number]") && window.__liveSockets?.some(s => s.readyState === WebSocket.OPEN)`, 8000);
        check(`tab ${i + 1} loads its diff and live updates while the other tabs stay open`, !!loaded, await b.eval(`({ ready: document.readyState, text: document.body.innerText.slice(0, 300), sockets: window.__liveSockets?.map(s => s.readyState) })`));
      }
      await b.screenshot(join(OUT, "shots", "ui-check-eight-tabs.png"));
      const responsive = await b.eval(`Promise.race([fetch("/api/ping", { headers: { "x-stet-token": sessionStorage.getItem("stet.token") } }).then(r => r.ok), new Promise(r => setTimeout(() => r(false), 3000))])`);
      check("API requests complete with eight live review tabs open", responsive === true, responsive);
    } finally {
      for (const context of tabs) await b.send("browsingContext.close", { context });
      b.context = original;
      await b.send("script.removePreloadScript", { script: preload.script });
    }

    // A continuous addition across paragraph and list spacing, interrupted by an unchanged list item.
    {
      const path = "added-blocks.md";
      const snapshot = (source: string) => {
        writeFileSync(join(repo, path), source + "\n");
        run(repo, ["git", "add", path]);
        return JSON.parse(run(repo, ["bun", CLI, "version", "create", "--json"])).version.number;
      };
      const from = snapshot("# Changes\n\nThe list follows.\n\n- Existing item");
      const to = snapshot("# Changes\n\nFirst paragraph.\n\nSecond paragraph.\n\nThe list follows.\n\n- First item\n- A second item that " + "wraps over several lines ".repeat(10) + "\n- Existing item\n- Last addition");
      const review = JSON.parse(run(repo, ["bun", CLI, "status", "--json"])).review.id;
      await b.navigate(`${url.split("#")[0]}#/compare/${from}..${to}?review=${review}&file=${path}`);
      const view = `document.querySelector('.md-view[data-file="${path}"]')`;
      await waitFor(`${view}?.querySelector(".md-cell li") && !document.querySelector(".view-fade")`, 10000);
      for (const mode of ["split", "unified"]) {
        const active = `${view}?.matches(".${mode === "split" ? "md-split" : "md-one"}")`;
        if (!(await b.eval(active))) await b.eval(`[...document.querySelectorAll(".compare-head .btn")].find(e => e.textContent === "${mode}").click(); true`);
        await waitFor(`${active} && !document.querySelector(".view-fade")`, 10000);
        const bars = await b.eval(`(() => {
          const nodes = [...${view}.querySelectorAll('.md-cell[data-side="new"] :is(p, li):not(.md-gap)')];
          return nodes.map((el, i) => {
            const bar = getComputedStyle(el, "::before");
            if (bar.content === "none") return "plain";
            const top = parseFloat(bar.top);
            if (top === 0) return "start";
            return i && el.getBoundingClientRect().top + top <= nodes[i - 1].getBoundingClientRect().bottom ? "joined" : "gap";
          });
        })()`);
        check(`${mode}: added paragraphs and list items share a bar until the unchanged item`,
          JSON.stringify(bars) === JSON.stringify(["start", "joined", "plain", "start", "joined", "plain", "start"]), bars);
      }
    }

    // One edit between two long stretches of unchanged code, with the bottom of the file initially on screen.
    {
      const file = join(repo, "src/ContextBars.kt");
      const source = Array.from({ length: 480 }, (_, i) => `val line${i + 1} = ${i + 1}`);
      const snapshot = () => {
        writeFileSync(file, source.join("\n") + "\n");
        run(repo, ["git", "add", "src/ContextBars.kt"]);
        return JSON.parse(run(repo, ["bun", CLI, "version", "create", "--json"])).version.number;
      };
      const from = snapshot();
      source[219] = "val line220 = 0";
      const to = snapshot();
      const review = JSON.parse(run(repo, ["bun", CLI, "status", "--json"])).review.id;
      await b.navigate(`${url.split("#")[0]}#/compare/${from}..${to}?review=${review}`);
      const root = `[...document.querySelectorAll(".codeview-host diffs-container")].find(c => c.shadowRoot.querySelector('[data-line="220"]'))?.shadowRoot`;
      const lineY = `(${root})?.querySelector('[data-line="220"]')?.getBoundingClientRect().top`;
      await waitFor(`${lineY} && !document.querySelector(".view-fade")`, 8000);
      for (const layout of ["split", "unified"]) {
        const mode = `(${root})?.querySelector("[data-diff-type]")?.getAttribute("data-diff-type")`;
        if (await b.eval(mode) !== layout) await keys(" ", "u", "d");
        await waitFor(`${mode} === "${layout}"`);
        for (const [edge, fraction, revealed] of [["first", 0.85, 216], ["last", 0.25, 224]] as const) {
          const bar = `(${root})?.querySelector('[data-expand-index][data-separator-${edge}]')`;
          const point = await b.eval(`(() => {
            const el = ${bar};
            if (!el) return null;
            const file = el.getRootNode().host.getBoundingClientRect();
            const rect = el.getBoundingClientRect();
            return { x: Math.round(file.left + file.width * ${fraction}), y: Math.round(rect.top + rect.height / 2) };
          })()`);
          const before = await b.eval(lineY);
          const all = layout === "unified" && edge === "first";
          if (all) await b.send("input.performActions", { context: b.context, actions: [{ type: "key", id: "kbd", actions: [{ type: "keyDown", value: KEY.Shift }] }] });
          if (point) await pointer([{ type: "pointerMove", ...point }, { type: "pointerDown", button: 0 }, { type: "pointerUp", button: 0 }]);
          if (all) await b.send("input.releaseActions", { context: b.context });
          const opened = await waitFor(`!!(${root})?.querySelector('[data-line="${revealed}"]')`, 2000);
          await sleep(250);
          const after = await b.eval(lineY);
          const scrollTop = await b.eval('document.querySelector(".codeview-host").scrollTop');
          check(`${layout}: clicking the empty part of the ${edge} context bar reveals lines and keeps the edit in place`,
            !!opened && typeof after === "number" && typeof before === "number" && Math.abs(after - before) <= 1 &&
            (!all || scrollTop > 2000), { point, opened, before, after, scrollTop });
        }
      }
    }

  } catch (e) {
    check("script ran to the end", false, (e as Error).message);
    await b.screenshot(join(OUT, "shots", "ui-check-error.png")).catch(() => null);
  } finally {
    await b.quit();
  }
} finally {
  await stopChildren();
}

if (!timedOut) process.exit(report() ? 1 : 0);
