import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeEach, expect, test } from "bun:test";
import type { CompareDto, GrepResultDto } from "../../src/core/types.ts";
import type { SearchScope } from "../../web/compare.ts";
import { forModule } from "../../test/helpers/modules.ts";
import type { DefsDto, Problem, Target } from "./types.ts";

const { describe } = forModule("nav");

const realFetch = globalThis.fetch;
GlobalRegistrator.register({ url: "http://127.0.0.1:4000/" });
(globalThis as { __STET_NO_WORKERS?: boolean }).__STET_NO_WORKERS = true;
/** What the page is answered with; a function, as the answer may depend on what was asked. */
let answer: ((url: URL) => unknown) | null = null;
const calls: URL[] = [];
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = new URL(String(input), "http://127.0.0.1:4000");
  calls.push(url);
  const own = answer?.(url);
  return Response.json(own === undefined ? { ok: true } : own);
}) as typeof fetch;

const { render } = await import("preact");
const state = await import("../../web/state.ts");
const compare = await import("../../web/compare.ts");
// the list of modules, after modules.tsx, which the modules in it import in their turn
const { WEB_MODULES } = await import("../../web/modules.gen.ts");
const keys = await import("../../web/keys.ts");
const { ChoiceDialog, question } = await import("../../web/components/Choice.tsx");
const mod = (await import("./web.tsx")).default;
// loaded with the page's code, after the test DOM is: loaded before, it would keep what it made without a window
const { marks } = await import("./ready.tsx");
// the page installs the modules as it starts
mod.install?.();

const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
// what gu starts is the page's own search: all of it goes back to what it was
const searchBefore = (): [string, boolean, SearchScope, string, GrepResultDto | null] => [compare.searchInput.value, compare.searchRegex.value, compare.searchScope.value, compare.searchQuery.value, compare.grepResult.value];
const searchAgain = (s: ReturnType<typeof searchBefore>) => {
  [compare.searchInput.value, compare.searchRegex.value, compare.searchScope.value, compare.searchQuery.value] = [s[0], s[1], s[2], s[3]];
  compare.grepResult.value = s[4];
};
const before = { status: state.status.peek(), route: state.route.peek(), compare: compare.compareData.peek(), codeFocus: compare.codeFocus.peek(), peek: compare.peek.peek(), search: searchBefore(), tab: compare.sideTab.value };
const hosts: HTMLElement[] = [];
const drawnHosts: HTMLElement[] = [];

afterAll(async () => {
  for (const h of hosts) render(null, h);
  state.status.value = before.status;
  state.route.value = before.route;
  compare.compareData.value = before.compare;
  compare.codeFocus.value = before.codeFocus;
  // the last test may leave a preview open, as gd opens one
  compare.peek.value = before.peek;
  compare.sideTab.value = before.tab;
  searchAgain(before.search);
  // the search waits for the typing to end: let it run on the input it had, before the test DOM goes
  await tick(300);
  searchAgain(before.search);
  Reflect.deleteProperty(document, "caretPositionFromPoint");
  await GlobalRegistrator.unregister();
  globalThis.fetch = realFetch;
});

const switched = (on: boolean) => {
  state.status.value = { review: { source: "worktree", baseRef: "main" }, versions: 1, versionsList: [], ui: { config: {}, modules: on ? ["images", "nav"] : ["images"] } } as never;
};

const DATA: CompareDto = {
  from: { ref: "base", sha: "s0", label: "base" },
  to: { ref: "v1", sha: "s1", label: "v1" },
  files: [{ path: "src/app.ts", oldPath: null, status: "M", additions: 1, deletions: 1, binary: false }],
  placements: [],
  outside: [],
};

/** A drawn line of code as the page draws it: in the shadow root of a diffs-container, on the new side or on the old one of a diff of two columns. */
function drawnLine(wrap: string, line: number, text: string, side: "additions" | "deletions" = "additions"): { host: HTMLElement; row: Element } {
  const wrapEl = document.createElement("div");
  wrapEl.className = wrap;
  const host = document.createElement("diffs-container");
  wrapEl.appendChild(host);
  document.body.appendChild(wrapEl);
  drawnHosts.push(wrapEl);
  // the page's own element has a shadow root already: its content is replaced with the line
  const root = host.shadowRoot ?? host.attachShadow({ mode: "open" });
  root.innerHTML = `<code data-code data-${side}><div data-content><div data-line="${line}">${text}</div></div></code>`;
  return { host, row: root.querySelector("[data-line]")! };
}

/** Selects `word` where it first is in the line's text, as the browser's selection; happy-dom has no caret API, so the module reads it from there. */
function select(row: Element, word: string): void {
  const text = [...row.childNodes].find((n): n is Text => n.nodeType === Node.TEXT_NODE && (n as Text).data.includes(word))!;
  const sel = window.getSelection()!;
  sel.removeAllRanges();
  sel.setBaseAndExtent(text, text.data.indexOf(word), text, text.data.indexOf(word) + word.length);
}

const click = (el: Element, opts: MouseEventInit = {}) => {
  const ev = new MouseEvent("click", { bubbles: true, composed: true, cancelable: true, button: 0, ctrlKey: true, clientX: 10, clientY: 10, ...opts });
  el.dispatchEvent(ev);
  return ev;
};

const target = (over: Partial<Target> = {}): Target => ({ path: "src/util.ts", line: 11, end: 13, kind: "function", name: "helper", via: "import", ...over });
const dto = (over: Partial<DefsDto> = {}): DefsDto => ({ path: "src/app.ts", sha: "s1", language: "TypeScript", words: [], problem: null, ms: 12, ...over });
const word = (targets: Target[], over: Partial<DefsDto["words"][number]> = {}) => ({ name: "helper", col: 16, here: false, targets, truncated: false, ...over });
const answers = (d: DefsDto) => {
  answer = () => d;
};

/** The dialog on screen, as it reads; `hint` is the block of what to do, when there is one. */
function dialog(): { title: string; text: string; hint: string | null; buttons: string[] } | null {
  const q = question.peek();
  if (!q) return null;
  const host = document.createElement("div");
  hosts.push(host);
  render(<ChoiceDialog />, host);
  return { title: q.title, text: host.querySelector(".choice-body")?.textContent ?? "", hint: host.querySelector(".nav-hint")?.textContent ?? null, buttons: [...host.querySelectorAll(".choice-options button")].map((b) => b.textContent ?? "") };
}
const closeDialog = () => question.peek()?.answer(null);

const navCalls = () => calls.filter((u) => u.pathname === "/api/nav/defs");
const asked = (u: URL) => ({ sha: u.searchParams.get("sha"), path: u.searchParams.get("path"), line: u.searchParams.get("line"), name: u.searchParams.get("name") });

/** Says where the point of the pointer is, for the marks: happy-dom has no caret API, so the test has. Gone before each test, as the other tests read the selection instead. */
function withCaret(node: Node, offset: number): void {
  Object.assign(document, { caretPositionFromPoint: () => ({ offsetNode: node, offset }) });
}
/** The pointer comes onto a line, without pressing anything. */
const move = (el: Element) => el.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, composed: true, clientX: 10, clientY: 10 }));
/** A plain click: the page's own, which the module hears too. */
const press = (el: Element) => click(el, { ctrlKey: false });
/** Two keys of the page, one after the other. */
const tap = (...ks: string[]) => ks.forEach((key) => keys.handleKey(new KeyboardEvent("keydown", { key })));
/** A frame for the pointer, the pause before the line is asked about, the answer, and a frame for what it draws. */
const settle = async () => {
  await tick();
  await tick(100);
  await tick();
};
const note = () => document.querySelector(".nav-tip")?.textContent ?? null;
/** The Changes page as the module needs it: where its lines are, and which is the cursor's. */
const nav = (placeOf: (el: Element) => { path: string; side: "additions"; line: number } | null, row?: Element) =>
  ({ placeOf, cursorElement: () => row ?? null, getScrollTop: () => 0 }) as unknown as typeof compare.compareNav.current;
const at = (line: number, row?: Element) => nav(() => ({ path: "src/app.ts", side: "additions", line }), row);

beforeEach(async () => {
  switched(true);
  answer = null;
  calls.length = 0;
  Reflect.deleteProperty(document, "caretPositionFromPoint");
  compare.peek.value = null;
  closeDialog();
  state.toast.value = null;
  state.route.value = { name: "compare", from: "base", to: "v1" };
  compare.compareData.value = DATA;
  compare.threadCode.value = null;
  compare.threadNav.current = null;
  compare.cursor.value = null;
  compare.codeFocus.value = false;
  for (const h of drawnHosts.splice(0)) h.remove();
  compare.compareNav.current = null;
  // the marks follow the page being reset: let them, before the test begins
  await settle();
});

describe("the nav module on the page", () => {
  test("it brings gd and gu to the Changes page and to a thread's code only while it is on", () => {
    switched(true);
    const rows = keys.webRows().filter((r) => r.id === "nav.def" || r.id === "nav.uses");
    expect(rows.map((r) => [r.id, r.keys, r.scope, r.ui, r.modes])).toEqual([
      ["nav.def", ["gd"], "changes", "web", ["normal", "visual"]],
      ["nav.def", ["gd"], "code", "web", ["normal", "visual"]],
      ["nav.uses", ["gu"], "changes", "web", ["normal", "visual"]],
      ["nav.uses", ["gu"], "code", "web", ["normal", "visual"]],
    ]);
    expect(mod.keys?.every((r) => keys.webRows().includes(r))).toBe(true);
    switched(false);
    expect(keys.webRows().filter((r) => r.id === "nav.def" || r.id === "nav.uses")).toEqual([]);
    // the click is installed with the page, built or enabled alike, and asks whether the module is on itself
    expect(WEB_MODULES.find((m) => m.id === "nav")).toBe(mod);
  });

  test("Ctrl+click on a name in the Changes page asks about it at the version and the file of its side, and opens the one place it is declared", async () => {
    switched(true);
    const { row } = drawnLine("", 7, "  const twice = helper(n);");
    compare.compareNav.current = { placeOf: (el: Element) => (el === row ? { path: "src/app.ts", side: "additions", line: 7 } : null), getScrollTop: () => 0 } as unknown as typeof compare.compareNav.current;
    answers(dto({ words: [word([target()])] }));
    select(row, "helper");
    const ev = click(row);
    // a click on a name is the module's alone
    expect(ev.defaultPrevented).toBe(true);
    await tick();
    expect(navCalls().map(asked)).toEqual([{ sha: "s1", path: "src/app.ts", line: "7", name: "helper" }]);
    expect(compare.peek.value).toEqual({ path: "src/util.ts", sha: "s1", label: "v1", line: 11, end: 13, jumped: true, note: "definition of helper · function" });
    expect(question.peek() === null).toBe(true);
  });

  test("a line on the old side is asked about at that version, with the file's name there", async () => {
    compare.compareData.value = { ...DATA, files: [{ ...DATA.files[0]!, oldPath: "src/old.ts" }] };
    const { row } = drawnLine("", 7, "  const twice = helper(n);");
    compare.compareNav.current = { placeOf: () => ({ path: "src/app.ts", side: "deletions", line: 7 }), getScrollTop: () => 0 } as unknown as typeof compare.compareNav.current;
    answers(dto({ words: [word([target()])] }));
    select(row, "helper");
    click(row);
    await tick();
    expect(navCalls().map(asked)).toEqual([{ sha: "s0", path: "src/old.ts", line: "7", name: "helper" }]);
    expect(compare.peek.value?.sha).toBe("s0");
  });

  test("several places: a choice of them, saying how each was found; Cancel stays put", async () => {
    const { row } = drawnLine("", 7, "  const twice = helper(n);");
    compare.compareNav.current = { placeOf: () => ({ path: "src/app.ts", side: "additions", line: 7 }), getScrollTop: () => 0 } as unknown as typeof compare.compareNav.current;
    answers(dto({ words: [word([target({ path: "deep/util.ts", via: "tree" }), target()])] }));
    select(row, "helper");
    click(row);
    await tick();
    expect(dialog()).toEqual({ title: "Definitions of helper", text: "2 places declare it in the tree of v1", hint: null, buttons: ["deep/util.ts:11 · function · elsewhere in the tree", "src/util.ts:11 · function · in a file it imports", "Cancel"] });
    question.peek()!.answer("1");
    await tick();
    expect(compare.peek.value).toMatchObject({ path: "src/util.ts", line: 11, note: "definition of helper · function" });
    compare.peek.value = null;
    click(row);
    await tick();
    question.peek()!.answer(null);
    await tick();
    expect(compare.peek.value).toBeNull();
  });

  test("nothing declares the name: a note, no preview", async () => {
    const { row } = drawnLine("", 7, "  const twice = helper(n);");
    compare.compareNav.current = { placeOf: () => ({ path: "src/app.ts", side: "additions", line: 7 }), getScrollTop: () => 0 } as unknown as typeof compare.compareNav.current;
    answers(dto({ words: [word([])] }));
    select(row, "helper");
    click(row);
    await tick();
    expect(compare.peek.value).toBeNull();
    expect(state.toast.value).toMatchObject({ text: "helper is not declared in the tree of v1: not in the file, in what it imports, nor elsewhere" });
  });

  test("a local of the function around the line: a note says where it is declared, no preview", async () => {
    const { row } = drawnLine("", 8, "  const d = distance(ORIGIN, { x: twice, y: 1 });");
    compare.compareNav.current = { placeOf: () => ({ path: "src/app.ts", side: "additions", line: 8 }), getScrollTop: () => 0 } as unknown as typeof compare.compareNav.current;
    answers(dto({ words: [{ ...word([]), name: "twice", local: 7 }] }));
    select(row, "twice");
    click(row);
    await tick();
    expect(compare.peek.value).toBeNull();
    expect(state.toast.value).toMatchObject({ text: "twice is a local of this function, declared on line 7" });
  });

  test("a lookup that cannot run: the reason as a note, and a dialog with the reason and what to do that stays until it is closed", async () => {
    const { row } = drawnLine("", 7, "  const twice = helper(n);");
    compare.compareNav.current = { placeOf: () => ({ path: "src/app.ts", side: "additions", line: 7 }), getScrollTop: () => 0 } as unknown as typeof compare.compareNav.current;
    const problem: Problem = {
      code: "no_grammar",
      message: "No tree-sitter grammar for TypeScript (typescript.so): names in .ts files stay where they are.",
      hint: "Add a grammar, either way:\n  In Neovim with nvim-treesitter: :TSInstall typescript.\n    tree-sitter build -o /home/me/.local/share/stet/grammars/typescript.so tree-sitter-typescript",
    };
    answers(dto({ words: [], problem }));
    select(row, "helper");
    click(row);
    await tick();
    expect(state.toast.value).toMatchObject({ text: problem.message, tone: "error" });
    expect(dialog()).toEqual({ title: "no grammar for this language", text: `${problem.message}${problem.hint}`, hint: problem.hint, buttons: ["Close"] });
    // once the reader closes it, with Esc, the next click is heard: nothing stayed locked
    question.peek()!.answer(null);
    answers(dto({ words: [word([target()])] }));
    click(row);
    await tick();
    expect(navCalls()).toHaveLength(2);
    expect(compare.peek.value?.note).toBe("definition of helper · function");
    expect(question.peek() === null).toBe(true);
    // nothing to do about a file that is not text: the reason alone
    answers(dto({ words: [], problem: { code: "not_text", message: "bin.ts is not a text file.", hint: null } satisfies Problem }));
    click(row);
    await tick();
    expect(question.peek()).toBeNull();
    expect(state.toast.value).toMatchObject({ text: "bin.ts is not a text file.", tone: "error" });
  });

  test("the module off: a click is left to the page, and nothing is asked", async () => {
    switched(false);
    const { row } = drawnLine("", 7, "  const twice = helper(n);");
    compare.compareNav.current = { placeOf: () => ({ path: "src/app.ts", side: "additions", line: 7 }), getScrollTop: () => 0 } as unknown as typeof compare.compareNav.current;
    select(row, "helper");
    expect(click(row).defaultPrevented).toBe(false);
    await tick();
    expect(navCalls()).toEqual([]);
    expect(state.toast.value).toBeNull();
  });

  test("a click that is not the module's: without Ctrl or Cmd, with another key held, on a button, or where no name is picked", async () => {
    const { row } = drawnLine("", 7, "  const twice = helper(n);");
    compare.compareNav.current = { placeOf: () => ({ path: "src/app.ts", side: "additions", line: 7 }), getScrollTop: () => 0 } as unknown as typeof compare.compareNav.current;
    select(row, "helper");
    answers(dto({ words: [word([target()])] }));
    expect(click(row, { ctrlKey: false }).defaultPrevented).toBe(false);
    expect(click(row, { ctrlKey: false, metaKey: true }).defaultPrevented).toBe(true);
    await tick();
    expect(navCalls()).toHaveLength(1);
    expect(click(row, { altKey: true }).defaultPrevented).toBe(false);
    expect(click(row, { shiftKey: true }).defaultPrevented).toBe(false);
    expect(click(row, { button: 2 }).defaultPrevented).toBe(false);
    expect(click(document.body).defaultPrevented).toBe(false);
    window.getSelection()!.removeAllRanges();
    expect(click(row).defaultPrevented).toBe(false);
    expect(navCalls()).toHaveLength(1);
  });

  test("in a preview: the name is asked about at the preview's version and file, and the next preview opens in its place", async () => {
    compare.peek.value = { path: "lib/x.ts", sha: "s9", label: "v9", line: 1 };
    const { row } = drawnLine("peek", 4, "const d = helper(1);");
    answers(dto({ words: [word([target({ path: "lib/x.ts", line: 9, end: 9, via: "file" })])] }));
    select(row, "helper");
    click(row);
    await tick();
    expect(navCalls().map(asked)).toMatchObject([{ sha: "s9", path: "lib/x.ts", line: "4", name: "helper" }]);
    expect(compare.peek.value).toEqual({ path: "lib/x.ts", sha: "s9", label: "v9", line: 9, end: 9, jumped: true, note: "definition of helper · function" });
  });

  test("gd: the names of the cursor line, or the selected one; in a thread's code at the step of the cursor's side", async () => {
    const { row } = drawnLine("", 7, "  const twice = helper(n);");
    compare.compareNav.current = { placeOf: () => ({ path: "src/app.ts", side: "additions", line: 7 }), cursorElement: () => row, getScrollTop: () => 0 } as unknown as typeof compare.compareNav.current;
    compare.cursor.value = { path: "src/app.ts", row: 6 };
    answers(dto({ words: [word([target({ name: "twice", line: 15, end: 15 })], { name: "twice" }), word([target()], { name: "helper" }), word([], { name: "n" })] }));
    expect(keys.handleKey(new KeyboardEvent("keydown", { key: "g" }))).toBe(true);
    expect(keys.handleKey(new KeyboardEvent("keydown", { key: "d" }))).toBe(true);
    await tick();
    // every name of the line, without one named
    expect(navCalls().map(asked)).toMatchObject([{ sha: "s1", path: "src/app.ts", line: "7" }]);
    expect(navCalls()[0]!.searchParams.has("name")).toBe(false);
    // two names are declared: the choice names them in the order of the line
    expect(dialog()).toEqual({ title: "Names of this line: which definition?", text: "2 names of this line are declared in the tree of v1", hint: null, buttons: ["twice: src/util.ts:15 · function · in a file it imports", "helper: src/util.ts:11 · function · in a file it imports", "Cancel"] });
    question.peek()!.answer("0");
    await tick();
    expect(compare.peek.value).toMatchObject({ line: 15, note: "definition of twice · function" });
    compare.peek.value = null;

    // the selected name, when the selection is on the cursor's line: asked about alone
    select(row, "helper");
    answers(dto({ words: [word([target()])] }));
    keys.handleKey(new KeyboardEvent("keydown", { key: "g" }));
    keys.handleKey(new KeyboardEvent("keydown", { key: "d" }));
    await tick();
    expect(navCalls().map(asked).at(-1)).toEqual({ sha: "s1", path: "src/app.ts", line: "7", name: "helper" });
    compare.peek.value = null;

    // a thread's page, its code having the keys: the step of the cursor's side, and the file's path there
    state.route.value = { name: "thread", id: 3 };
    // the page clears the thread's code as the page changes: what it shows is set again after
    await tick();
    compare.codeFocus.value = true;
    compare.cursor.value = { path: "src/app.ts", row: 6 };
    compare.threadCode.value = {
      file: { fd: { name: "src/app.ts" } } as never,
      old: { sha: "s0", label: "base", path: "src/old.ts", ref: "base" },
      now: { sha: "s1", label: "v1", path: "src/app.ts", ref: "v1" },
      thread: 3,
      newest: "s1",
      start: 7,
    };
    compare.threadNav.current = { placeOf: () => ({ path: "src/app.ts", side: "deletions", line: 7 }), cursorElement: () => row, getScrollTop: () => 0 } as unknown as typeof compare.threadNav.current;
    window.getSelection()!.removeAllRanges();
    answers(dto({ words: [word([target()])] }));
    keys.handleKey(new KeyboardEvent("keydown", { key: "g" }));
    keys.handleKey(new KeyboardEvent("keydown", { key: "d" }));
    await tick();
    expect(navCalls().map(asked).at(-1)).toMatchObject({ sha: "s0", path: "src/old.ts", line: "7" });
    expect(navCalls().at(-1)!.searchParams.has("name")).toBe(false);
    expect(compare.peek.value).toMatchObject({ sha: "s0", label: "base", note: "definition of helper · function" });

    // the cursor on nothing the module can place: a note says where gd works
    compare.threadNav.current = null;
    keys.handleKey(new KeyboardEvent("keydown", { key: "g" }));
    keys.handleKey(new KeyboardEvent("keydown", { key: "d" }));
    await tick();
    expect(state.toast.value).toMatchObject({ text: "gd follows a name on a line of the Changes diff or of a thread's code, or one under the pointer" });
  });
});

describe("names shown ready, and gu", () => {
  const GEO = { name: "distance", path: "src/geo.ts", line: 3, end: 9 };
  const HELPER = "  const twice = helper(n);";
  const LINE = "  const d = distance(ORIGIN, { x: twice, y: 1 });";
  const none = { line: [], single: [], focus: [] };

  /**
   * The answers of the lines the tests work on, by line number. As the server answers, the name asked about by name
   * is the one answered for.
   */
  const answerLines = (extra: Record<string, DefsDto["words"]> = {}) => {
    const all: Record<string, DefsDto["words"]> = {
      "7": [word([target({ path: "src/util.ts", line: 1 })], { name: "helper" }), word([], { name: "twice", here: true }), word([], { name: "n", local: 5 })],
      "8": [word([target(GEO)], { name: "distance" }), word([target({ name: "ORIGIN", path: "src/util.ts", line: 5 })], { name: "ORIGIN" }), word([], { name: "twice", local: 7 }), word([], { name: "d", here: true })],
      ...extra,
    };
    answer = (url) => {
      const name = url.searchParams.get("name");
      const words = all[url.searchParams.get("line") ?? ""] ?? [];
      return dto({ words: name ? words.filter((w) => w.name === name) : words });
    };
  };

  test("under the pointer: a name is marked as the one the keys act on once its line is known to have a definition for it, and after a moment a note says where; a local is not marked", async () => {
    const { row } = drawnLine("", 7, HELPER);
    compare.compareNav.current = at(7);
    answerLines();
    // the caret before the bracket that ends helper
    withCaret(row.firstChild!, 22);
    move(row);
    await tick();
    // nothing is marked before the lookup answered
    expect(navCalls()).toEqual([]);
    expect(marks()).toEqual(none);
    await tick(80);
    expect(navCalls().map(asked)).toEqual([{ sha: "s1", path: "src/app.ts", line: "7", name: null }]);
    expect(marks()).toEqual({ ...none, focus: ["helper"] });
    expect(note()).toBeNull();
    await tick(420);
    expect(note()).toBe("helper → src/util.ts:1gd · Ctrl+click definition · gu · double-click usages");
    // the pointer comes onto a name the line itself declares: not marked, and the note goes; the line is not asked about again
    withCaret(row.firstChild!, 9);
    move(row);
    await settle();
    expect(marks()).toEqual(none);
    expect(note()).toBeNull();
    // nor onto a space
    withCaret(row.firstChild!, 1);
    move(row);
    await settle();
    expect(marks()).toEqual(none);
    expect(navCalls()).toHaveLength(1);
  });

  test("several definitions: the note says how many and where the first is; a pointer passing over the code asks about nothing", async () => {
    const { row } = drawnLine("", 6, "  const once = helper(n);");
    compare.compareNav.current = at(6);
    answerLines({ "6": [word([target(), target({ path: "deep/util.ts", via: "tree" })], { name: "helper" }), word([], { name: "once", here: true })] });
    // the caret before the bracket that ends helper
    withCaret(row.firstChild!, 21);
    move(row);
    await settle();
    expect(marks()).toEqual({ ...none, focus: ["helper"] });
    await tick(420);
    expect(note()).toBe("helper → 2 definitions, the first in src/util.ts:11gd · Ctrl+click definition · gu · double-click usages");
    // a pointer that passes by: the line is asked about only when the pointer is still there after the pause
    const other = drawnLine("", 9, "  return helper(twice);");
    compare.compareNav.current = at(9);
    withCaret(other.row.firstChild!, 10);
    move(other.row);
    await tick();
    move(document.body);
    expect(note()).toBeNull();
    await tick(150);
    expect(navCalls().map((u) => asked(u).line)).toEqual(["6"]);
  });

  test("the line of the cursor: every name of it that gd can follow is underlined, and with one such name that one has a solid underline; a lookup that cannot run, or fails, marks nothing, says nothing, and is asked again", async () => {
    const { row } = drawnLine("", 8, LINE);
    compare.compareNav.current = at(8, row);
    answerLines({ "10": [word([target({ path: "src/util.ts", line: 1 })], { name: "helper" }), word([], { name: "twice", local: 7 })] });
    compare.cursor.value = { path: "src/app.ts", row: 7 };
    await settle();
    expect(marks()).toEqual({ ...none, line: ["distance", "ORIGIN"] });
    expect(navCalls().map(asked)).toEqual([{ sha: "s1", path: "src/app.ts", line: "8", name: null }]);
    // a line with one name to follow: that one is underlined solid, as where gd goes from here
    const one = drawnLine("", 10, "  return helper(twice);");
    compare.compareNav.current = at(10, one.row);
    compare.cursor.value = { path: "src/app.ts", row: 9 };
    await settle();
    expect(marks()).toEqual({ ...none, single: ["helper"] });
    // the cursor leaves the code: nothing stays underlined
    compare.compareNav.current = nav(() => null);
    compare.cursor.value = { path: "src/app.ts", row: 11 };
    await settle();
    expect(marks()).toEqual(none);
    // no tree-sitter on the machine
    const other = drawnLine("", 12, "  return d;");
    compare.compareNav.current = at(12, other.row);
    answer = () => dto({ words: [], problem: { code: "no_tool", message: "tree-sitter is not found.", hint: "Install it with your package manager." } satisfies Problem });
    compare.cursor.value = { path: "src/app.ts", row: 11 };
    await settle();
    expect(marks()).toEqual(none);
    expect(state.toast.value).toBeNull();
    expect(question.peek()).toBeNull();
    // that answer is not kept, nor is one that failed: the line is asked about again when the cursor comes back to it
    answer = () => {
      throw new Error("the server is down");
    };
    compare.cursor.value = { path: "src/app.ts", row: 10 };
    await settle();
    expect(marks()).toEqual(none);
    answers(dto({ words: [] }));
    compare.cursor.value = { path: "src/app.ts", row: 9 };
    await settle();
    expect(navCalls().map((u) => asked(u).line)).toEqual(["8", "10", "12", "12", "12"]);
    // a line answered once is not asked about again
    compare.compareNav.current = at(8, row);
    compare.cursor.value = { path: "src/app.ts", row: 7 };
    await settle();
    expect(marks()).toEqual({ ...none, line: ["distance", "ORIGIN"] });
    expect(navCalls()).toHaveLength(5);
  });

  test("a click on a name: it stays the one the keys act on, gd follows it without asking which name of the line was meant, and the jump consumes the click", async () => {
    const { row } = drawnLine("", 8, LINE);
    compare.compareNav.current = at(8, row);
    answerLines();
    const text = row.firstChild!;
    // the caret before the bracket that ends distance; a plain click is left to the page
    withCaret(text, 20);
    expect(press(row).defaultPrevented).toBe(false);
    await settle();
    expect(marks()).toEqual({ ...none, focus: ["distance"] });
    // two names of the line have a definition, and the cursor is on none: the clicked one is followed
    tap("g", "d");
    await tick();
    expect(navCalls().map(asked).at(-1)).toEqual({ sha: "s1", path: "src/app.ts", line: "8", name: "distance" });
    expect(question.peek()).toBeNull();
    expect(compare.peek.value).toMatchObject({ path: "src/geo.ts", line: 3, note: "definition of distance · function" });
    // the jump consumed the click: back from it, nothing looks chosen
    await tick();
    expect(marks().focus).toEqual([]);
    compare.peek.value = null;
    await tick();

    // the cursor on the same line, as that same click puts it there: every name of it that can be followed is underlined
    compare.cursor.value = { path: "src/app.ts", row: 7 };
    await settle();
    expect(marks()).toEqual({ ...none, line: ["distance", "ORIGIN"] });
    withCaret(text, 27);
    press(row);
    await settle();
    expect(marks()).toEqual({ line: ["distance"], single: [], focus: ["ORIGIN"] });
    // Esc ends it
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    expect(marks().focus).toEqual([]);
    press(row);
    await settle();
    expect(marks().focus).toEqual(["ORIGIN"]);
    // so does a move of the cursor by the keys
    const other = drawnLine("", 14, "  return d;");
    compare.compareNav.current = at(14, other.row);
    compare.cursor.value = { path: "src/app.ts", row: 13 };
    await settle();
    expect(marks().focus).toEqual([]);
    // and another click: on a name that has no definition to go to
    compare.compareNav.current = at(8, row);
    withCaret(text, 35);
    press(row);
    await settle();
    expect(marks().focus).toEqual([]);
    withCaret(text, 27);
    press(row);
    await settle();
    expect(marks().focus).toEqual(["ORIGIN"]);
    // or anywhere outside the code
    press(document.body);
    expect(marks().focus).toEqual([]);
  });

  test("the pointer and a click disagree: the name under the pointer is the one gd and gu act on, and the click is back once the pointer left it", async () => {
    const helper = drawnLine("", 7, HELPER);
    const { row } = drawnLine("", 8, LINE);
    // the line of each row as it is, and the cursor on the line of helper
    compare.compareNav.current = nav((el) => (el === row ? { path: "src/app.ts", side: "additions", line: 8 } : { path: "src/app.ts", side: "additions", line: 7 }), helper.row);
    answerLines();
    // the report: helper is clicked, gd goes to it, the reader comes back and rests the pointer on distance
    withCaret(helper.row.firstChild!, 22);
    press(helper.row);
    await settle();
    expect(marks()).toEqual({ ...none, focus: ["helper"] });
    tap("g", "d");
    await tick();
    expect(compare.peek.value).toMatchObject({ path: "src/util.ts", line: 1, note: "definition of helper · function" });
    await tick();
    compare.peek.value = null;
    await tick();
    expect(marks()).toEqual(none);
    // the cursor stayed on the line of helper: its one name is where gd goes from here, and its underline says so
    compare.cursor.value = { path: "src/app.ts", row: 6 };
    await settle();
    expect(marks()).toEqual({ ...none, single: ["helper"] });
    // the pointer rests on distance: that is the name the keys act on now, and helper steps back to dots
    withCaret(row.firstChild!, 20);
    move(row);
    await settle();
    expect(marks()).toEqual({ line: ["helper"], single: [], focus: ["distance"] });
    tap("g", "d");
    await tick();
    expect(navCalls().map(asked).at(-1)).toEqual({ sha: "s1", path: "src/app.ts", line: "8", name: "distance" });
    expect(compare.peek.value).toMatchObject({ path: "src/geo.ts", line: 3, note: "definition of distance · function" });
    await tick();
    compare.peek.value = null;
    await tick();

    // under a pointer resting on a name without a definition, a name that was clicked is still the one the keys act on
    withCaret(row.firstChild!, 27);
    press(row);
    await settle();
    expect(marks()).toEqual({ line: ["helper"], single: [], focus: ["ORIGIN"] });
    withCaret(row.firstChild!, 35);
    move(row);
    await settle();
    expect(marks()).toEqual({ line: ["helper"], single: [], focus: ["ORIGIN"] });
    tap("g", "d");
    await tick();
    expect(navCalls().map(asked).at(-1)).toEqual({ sha: "s1", path: "src/app.ts", line: "8", name: "ORIGIN" });
    await tick();
    compare.peek.value = null;
    await tick();

    // gu takes the name under the pointer as gd does, and is no jump: once the pointer left, the click is the one again
    withCaret(row.firstChild!, 27);
    press(row);
    await settle();
    expect(marks()).toEqual({ line: ["helper"], single: [], focus: ["ORIGIN"] });
    withCaret(row.firstChild!, 20);
    move(row);
    await settle();
    expect(marks()).toEqual({ line: ["helper", "ORIGIN"], single: [], focus: ["distance"] });
    tap("g", "u");
    await tick();
    expect(compare.searchInput.value).toBe("\\bdistance\\b");
    move(document.body);
    await settle();
    expect(marks()).toEqual({ line: ["helper"], single: [], focus: ["ORIGIN"] });
    expect(note()).toBeNull();
  });

  test("a name of the cursor line is clicked and the pointer rests on a name of another line: the one clicked is underlined once, and is the one marked strongly again once the pointer left", async () => {
    const helper = drawnLine("", 7, HELPER);
    const { row } = drawnLine("", 8, LINE);
    compare.compareNav.current = nav((el) => (el === row ? { path: "src/app.ts", side: "additions", line: 8 } : { path: "src/app.ts", side: "additions", line: 7 }), helper.row);
    answerLines();
    // the cursor is on the line of helper, and its one name is clicked there
    compare.cursor.value = { path: "src/app.ts", row: 6 };
    await settle();
    expect(marks()).toEqual({ ...none, single: ["helper"] });
    withCaret(helper.row.firstChild!, 22);
    press(helper.row);
    await settle();
    expect(marks()).toEqual({ ...none, focus: ["helper"] });
    withCaret(row.firstChild!, 20);
    move(row);
    await settle();
    // helper is a name of the line of the cursor and the name last clicked: one underline, not two
    expect(marks()).toEqual({ line: ["helper"], single: [], focus: ["distance"] });
    move(document.body);
    await settle();
    expect(marks()).toEqual({ ...none, focus: ["helper"] });
  });

  test("gd pressed while the line of the name under the pointer is still being asked about waits for that answer, then follows that name", async () => {
    const { row } = drawnLine("", 8, LINE);
    compare.compareNav.current = at(8);
    answerLines({ "18": [word([target(GEO)], { name: "distance" }), word([], { name: "twice", local: 7 })] });
    // a name is clicked first: without the pointer it would be the one followed
    withCaret(row.firstChild!, 27);
    press(row);
    await settle();
    expect(marks().focus).toEqual(["ORIGIN"]);
    // the pointer comes onto a name of a line not asked about yet, and the answer is slow
    const far = drawnLine("", 18, "  return distance(twice);");
    compare.compareNav.current = at(18);
    const quick = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((r) => setTimeout(() => r(quick(input, init)), 150))) as typeof fetch;
    try {
      // the caret before the bracket that ends distance
      withCaret(far.row.firstChild!, 17);
      move(far.row);
      await tick();
      expect(marks().focus).toEqual(["ORIGIN"]);
      tap("g", "d");
      await tick(400);
      expect(navCalls().map(asked).at(-1)).toEqual({ sha: "s1", path: "src/app.ts", line: "18", name: "distance" });
      expect(compare.peek.value).toMatchObject({ path: "src/geo.ts", line: 3, note: "definition of distance · function" });
    } finally {
      globalThis.fetch = quick;
    }
  });

  test("gu: the selected name, else the one last clicked, else the names of the cursor line that have a definition: several are a choice, one is searched at once", async () => {
    const { row } = drawnLine("", 8, LINE);
    compare.compareNav.current = at(8, row);
    answerLines({ "1": [word([target(GEO)], { name: "distance" })] });
    compare.cursor.value = { path: "src/app.ts", row: 7 };
    // two names have a definition and none is picked: a choice of the names
    tap("g", "u");
    await tick();
    expect(dialog()).toEqual({ title: "Usages of which name?", text: "2 names of this line have a definition in the tree of v1", hint: null, buttons: ["distance · src/geo.ts:3", "ORIGIN · src/util.ts:5", "Cancel"] });
    question.peek()!.answer("1");
    await tick();
    expect([compare.searchInput.value, compare.searchRegex.value, compare.searchScope.value]).toEqual(["\\bORIGIN\\b", true, "files"]);
    // Cancel searches for nothing
    tap("g", "u");
    await tick();
    question.peek()!.answer(null);
    await tick();
    expect(compare.searchInput.value).toBe("\\bORIGIN\\b");
    // the selected name, when the selection is on the cursor's line
    select(row, "distance");
    tap("g", "u");
    await tick();
    expect(compare.searchInput.value).toBe("\\bdistance\\b");
    window.getSelection()!.removeAllRanges();
    // the name last clicked
    withCaret(row.firstChild!, 27);
    press(row);
    await settle();
    tap("g", "u");
    await tick();
    expect(compare.searchInput.value).toBe("\\bORIGIN\\b");

    // a line with one name that has a definition: searched for without a question
    const one = drawnLine("", 1, 'import { distance } from "./geo";');
    compare.compareNav.current = at(1, one.row);
    compare.cursor.value = { path: "src/app.ts", row: 0 };
    await settle();
    expect(marks()).toEqual({ ...none, single: ["distance"] });
    tap("g", "u");
    await settle();
    expect(compare.searchInput.value).toBe("\\bdistance\\b");
    // a line with no such name: a note, and no search
    const nothing = drawnLine("", 2, "  return twice;");
    answers(dto({ words: [word([], { name: "twice", local: 7 })] }));
    compare.compareNav.current = at(2, nothing.row);
    compare.cursor.value = { path: "src/app.ts", row: 1 };
    await settle();
    tap("g", "u");
    await settle();
    expect(state.toast.value).toMatchObject({ text: "no name on this line has a definition, so there is none to find the uses of" });
    expect(compare.searchInput.value).toBe("\\bdistance\\b");
    // the cursor on no line of code: a note says where gu works
    compare.compareNav.current = nav(() => null);
    compare.cursor.value = { path: "src/app.ts", row: 2 };
    tap("g", "u");
    await tick();
    expect(state.toast.value).toMatchObject({ text: "gu finds where a name is used: select one, rest the pointer on one, or put the cursor on a line of the Changes diff or of a thread's code" });
  });

  test("a diff of two columns: the cursor goes to the new side's row of the line clicked on the old side; the name clicked stays the one the keys act on, and gd follows it at the version of that side", async () => {
    const old = drawnLine("", 17, "  const d = distance(ORIGIN, { x: twice, y: 1 });", "deletions");
    const now = drawnLine("", 17, "  const d = distance(ORIGIN, { x: twice, y: 2 });", "additions");
    const elsewhere = drawnLine("", 19, "  return d;", "additions");
    compare.compareNav.current = {
      placeOf: (el: Element) => (el === old.row ? { path: "src/app.ts", side: "deletions", line: 17 } : el === now.row ? { path: "src/app.ts", side: "additions", line: 17 } : null),
      // the page puts the cursor on the new side's row of the line; a move by the keys goes on from there
      cursorElement: (c: { row: number }) => (c.row === 8 ? elsewhere.row : now.row),
      getScrollTop: () => 0,
    } as unknown as typeof compare.compareNav.current;
    // the answer takes longer than the cursor takes to move by the click: nothing of the click may go meanwhile
    const quick = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((r) => setTimeout(() => r(quick(input, init)), 150))) as typeof fetch;
    try {
      answers(dto({ words: [word([target(GEO)], { name: "distance" })] }));
      // the caret before the bracket that ends distance, on the old side's row
      withCaret(old.row.firstChild!, 20);
      press(old.row);
      compare.cursor.value = { path: "src/app.ts", row: 6 };
      await settle();
      expect(marks().focus).toEqual(["distance"]);
      // the cursor's line, on the new side, was asked about and has the name: marked strongly on the old side's row, it is not underlined here
      await tick(200);
      expect(navCalls().map(asked)).toContainEqual({ sha: "s1", path: "src/app.ts", line: "17", name: null });
      expect(marks().line).toEqual([]);
      // the pointer comes to rest on the name just clicked, as it does when the browser tells of a move under a pointer
      // that stayed: it is the same name, on the side where it was clicked, and the picture does not change
      move(old.row);
      await settle();
      expect(marks()).toEqual({ ...none, focus: ["distance"] });
      tap("g", "d");
      // through the slow answer, as everything here
      await tick(400);
      expect(navCalls().map(asked).at(-1)).toEqual({ sha: "s0", path: "src/app.ts", line: "17", name: "distance" });
      expect(compare.peek.value).toMatchObject({ sha: "s0", label: "base", note: "definition of distance · function" });
      // the jump consumed the click
      await tick();
      expect(marks().focus).toEqual([]);
    } finally {
      globalThis.fetch = quick;
    }
    // a move of the cursor by the keys ends a click, as anywhere else
    compare.peek.value = null;
    await tick();
    withCaret(old.row.firstChild!, 20);
    press(old.row);
    await settle();
    expect(marks().focus).toEqual(["distance"]);
    compare.cursor.value = { path: "src/app.ts", row: 8 };
    await settle();
    expect(marks().focus).toEqual([]);
  });

  test("in a preview: a click on the name of the definition shown, then gu, searches for that name; gd follows it from there too, and that jump consumes the click", async () => {
    compare.peek.value = { path: "src/geo.ts", sha: "s1", label: "v1", line: 3 };
    await tick();
    const { row } = drawnLine("peek", 3, "export function distance(a: Point, b: Point) {");
    answers(dto({ path: "src/geo.ts", words: [word([target({ ...GEO, via: "file" })], { name: "distance" })] }));
    // the caret before the bracket that ends distance
    withCaret(row.firstChild!, 24);
    press(row);
    await settle();
    expect(marks()).toEqual({ ...none, focus: ["distance"] });
    expect(navCalls().map(asked)).toEqual([{ sha: "s1", path: "src/geo.ts", line: "3", name: null }]);
    // the cursor is on no line: the clicked name is what gu has, and gu is no jump
    tap("g", "u");
    await tick();
    expect(compare.searchInput.value).toBe("\\bdistance\\b");
    expect(marks().focus).toEqual(["distance"]);
    tap("g", "d");
    await tick();
    expect(navCalls().map(asked).at(-1)).toEqual({ sha: "s1", path: "src/geo.ts", line: "3", name: "distance" });
    expect(compare.peek.value).toMatchObject({ path: "src/geo.ts", line: 3, note: "definition of distance · function" });
    await tick();
    expect(marks().focus).toEqual([]);
  });
});
