import "./web.css";
import { effect } from "@preact/signals";
import type { KeyRow } from "../../src/ui/keys/table.ts";
import type { Side } from "../../src/ui/search.ts";
import { call } from "../../web/api.ts";
import { ask } from "../../web/components/Choice.tsx";
import { compareData, compareNav, cursor, linesNav, onThreadPage, peek, threadCode, threadNav } from "../../web/compare.ts";
import { drawnLines } from "../../web/lib/marks.ts";
import { webModules, type WebModule } from "../../web/modules.tsx";
import { guard, notify, route } from "../../web/state.ts";
import { findUsages, hasCaret, selectedWord, selectName, wordAt, type Point } from "../../web/usages.ts";
import { installMarks, note, occurrences, setMark } from "./ready.tsx";
import type { DefsDto, ProblemCode, Target, Word } from "./types.ts";

/** A name the page asks about: what `modules/nav/core.ts` accepts. */
const NAME = /^[\p{L}_$][\p{L}\p{N}_$#]{0,127}$/u;

/** The characters a name is made of where it is taken from the code: `$` too, as JavaScript and Kotlin have it. */
const NAME_CHAR = /[\p{L}\p{N}_$]/u;

/** How long the pointer rests on a name, or the cursor on a line, before it is asked about: what passes by asks about nothing. */
const PAUSE = 60;

/** How long the pointer rests on a name before the note beside it comes. */
const NOTE_AFTER = 400;

/** The lines asked about, kept for the page: when there are too many, the first asked goes first. */
const MAX_LINES = 2000;

/** The file of a line of code, at the version the line shows. */
interface Version {
  path: string;
  sha: string;
  label: string;
}

/** A line of that file. */
interface Place extends Version {
  line: number;
}

/** A name on the page: its text, the range it takes in its line, and where that line is. */
interface Shown {
  word: string;
  range: Range;
  row: Element;
  at: Place;
}

type Cursor = NonNullable<ReturnType<typeof cursor.peek>>;

/** A line the cursor is on. */
interface Line {
  el: Element;
  at: Place;
}

const on = () => webModules.value.some((m) => m.id === "nav");
const keyOf = (at: Place): string => `${at.sha}\n${at.path}\n${at.line}`;
const sameRange = (a: Range, b: Range): boolean => a.startContainer === b.startContainer && a.startOffset === b.startOffset && a.endOffset === b.endOffset;

/** A thread's code: the step the side shows, and the file's path there. A line both sides have is the new one's. */
function threadSide(side: Side): Version | null {
  const c = threadCode.peek();
  if (!c) return null;
  const s = side === "deletions" ? c.old : c.now;
  return { path: s.path, sha: s.sha, label: s.label };
}

/** The Changes page: the file's name at that version, which differs for a renamed one on the old side. */
function compareSide(side: Side, path: string): Version | null {
  const d = compareData.peek();
  if (!d) return null;
  const old = side === "deletions";
  const end = old ? d.from : d.to;
  return { path: (old ? d.files.find((f) => f.path === path)?.oldPath : null) ?? path, sha: end.sha, label: end.label };
}

/** The version a side of a line of the page's code shows: a thread's step, or an end of the Changes page's range. */
const versionOf = (side: Side, path: string): Version | null => (onThreadPage.peek() ? threadSide(side) : compareSide(side, path));

/**
 * Where the pointer or a click is in code the module reads: the line, and that line's place. Null outside such code:
 * in the guide, in a block of Markdown, on anything that is not a line of a code block.
 */
function placeAt(p: Point): { row: Element; at: Place } | null {
  const row = p.path.find((n): n is Element => n instanceof Element && n.matches("[data-content] > [data-line]"));
  const code = p.path.find((n): n is Element => n instanceof Element && n.localName === "diffs-container");
  const side = row && code ? drawnLines(code).find((r) => r.el === row)?.at[0] : null;
  if (!row || !side) return null;
  const shown = p.path.some((n) => n instanceof Element && n.classList.contains("peek")) ? peek.peek() : null;
  const handle = onThreadPage.peek() ? threadNav.current : compareNav.current;
  const where = shown ? { path: shown.path, side: side[0] as Side, line: side[1] } : (handle?.placeOf(row) ?? null);
  const version = shown ?? (where ? versionOf(where.side, where.path) : null);
  return where && version ? { row, at: { ...version, line: where.line } } : null;
}

/** The name at a point of the code, when it is one the lookup takes; null elsewhere: on a space, a bracket, a number. */
function shownAt(p: Point): Shown | null {
  const found = placeAt(p);
  if (!found) return null;
  const w = wordAt(p, found.row, NAME_CHAR, 1);
  return w && NAME.test(w.word) ? { word: w.word, range: w.range, row: found.row, at: found.at } : null;
}

const TITLE: Record<ProblemCode, string> = {
  no_tool: "tree-sitter is not found",
  old_tool: "this tree-sitter cannot load a grammar",
  no_grammar: "no grammar for this language",
  no_rules: "no rules for this language yet",
  unknown_language: "not a language stet knows",
  bad_grammar: "the grammar does not load",
  too_large: "the file is too large to parse",
  not_text: "not a text file",
  failed: "tree-sitter did not answer",
};

const VIA: Record<Target["via"], string> = { file: "in this file", import: "in a file it imports", tree: "elsewhere in the tree" };

/** Where a name's definition is, in the few words of a note or of a choice: the place, or how many places there are. */
function placeOf(w: Word): string {
  const first = w.targets[0]!;
  return w.targets.length === 1 ? `${first.path}:${first.line}` : `${w.targets.length} definitions, the first in ${first.path}:${first.line}`;
}

/** Several places: a choice of them, the names of the line in their order. */
async function choose(words: Word[], at: Version): Promise<Target | null> {
  const many = words.length > 1;
  const targets = words.flatMap((w) => w.targets.map((t) => ({ name: w.name, t })));
  const more = words.some((w) => w.truncated);
  const picked = await ask(
    many ? "Names of this line: which definition?" : `Definitions of ${words[0]!.name}`,
    <p class="nav-where">
      {many ? `${words.length} names of this line are declared in the tree of ${at.label}` : `${targets.length} places declare it in the tree of ${at.label}`}
      {more ? "; more than are listed" : ""}
    </p>,
    targets.map((x, i) => ({ value: String(i), label: `${many ? `${x.name}: ` : ""}${x.t.path}:${x.t.line} · ${x.t.kind} · ${VIA[x.t.via]}` })),
  );
  return picked === null ? null : (targets[Number(picked)]?.t ?? null);
}

/** Several names of a line to search for: a choice of the names. */
async function chooseName(words: Word[], at: Version): Promise<Word | null> {
  const picked = await ask(
    "Usages of which name?",
    <p class="nav-where">
      {words.length} names of this line have a definition in the tree of {at.label}
    </p>,
    words.map((w, i) => ({ value: String(i), label: `${w.name} · ${placeOf(w)}` })),
  );
  return picked === null ? null : (words[Number(picked)] ?? null);
}

/** Where the names of a line are declared, and what to do with it: one definition opens, several are a choice. */
async function land(dto: DefsDto, at: Version, name: string | null): Promise<void> {
  const { problem } = dto;
  if (problem) {
    notify(problem.message, "error");
    if (problem.hint) {
      await ask(
        TITLE[problem.code],
        <div class="nav-problem">
          <p>{problem.message}</p>
          <pre class="nav-hint">{problem.hint}</pre>
        </div>,
        [],
        "Close",
      );
    }
    return;
  }
  const found = dto.words.filter((w) => w.targets.length > 0);
  if (!found.length) {
    // a local or a parameter of the function around the line is declared in this file, though it is no place to jump to
    const locals = dto.words.filter((w) => w.local !== undefined);
    const asked = name ? locals.filter((w) => w.name === name) : locals.length === dto.words.length ? locals : [];
    if (asked.length === 1) {
      notify(`${asked[0]!.name} is a local of this function, declared on line ${asked[0]!.local}`, "info");
      return;
    }
    if (asked.length > 1) {
      notify(`locals of this function: ${asked.map((w) => `${w.name} (line ${w.local})`).join(", ")}`, "info");
      return;
    }
    const where = `in the tree of ${at.label}: not in the file, in what it imports, nor elsewhere`;
    notify(name ? `${name} is not declared ${where}` : `no name on this line is declared ${where}`, "info");
    return;
  }
  const target = found.length === 1 && found[0]!.targets.length === 1 ? found[0]!.targets[0]! : await choose(found, at);
  // a choice closed is no jump: the name last clicked stays the one the keys act on
  if (!target) return;
  // the jump consumes the click: back from it, nothing looks chosen
  dropFocus();
  // jumps.ts is loaded here, not above: a module's web part is made while compare.ts still is, and the modules
  // jumps.ts brings read what compare.ts makes
  const { openPeek } = await import("../../web/jumps.ts");
  openPeek({ path: target.path, sha: at.sha, label: at.label, line: target.line, end: target.end, jumped: true, note: `definition of ${target.name} · ${target.kind}` });
}

let busy = false;

/** Asks the server where the names of a line are declared; a second ask on the heels of the first is dropped. */
async function follow(at: Place, name: string | null): Promise<void> {
  if (busy) return;
  busy = true;
  let dto: DefsDto | undefined;
  try {
    dto = await guard(call<DefsDto>("GET", "/api/nav/defs", { query: { sha: at.sha, path: at.path, line: at.line, ...(name ? { name } : {}) } }));
  } finally {
    // set free before what is shown: a dialog stays until it is closed, and the next click must be heard meanwhile
    busy = false;
  }
  if (!dto) return;
  // this answer is newer than the one the marks may hold for the line, from before a tool or a grammar was added
  lines.delete(keyOf(at));
  await land(dto, at, name);
}

/** The lines asked about, by version, file and number, so that `gd`, a hover and a click ask a line once. */
const lines = new Map<string, Promise<DefsDto>>();

/** What a line has, from the endpoint `gd` asks: once for the page. */
function lineInfo(at: Place): Promise<DefsDto> {
  const key = keyOf(at);
  const known = lines.get(key);
  if (known) return known;
  const first = lines.keys().next().value;
  if (lines.size >= MAX_LINES && first !== undefined) lines.delete(first);
  const asked = call<DefsDto>("GET", "/api/nav/defs", { query: { sha: at.sha, path: at.path, line: at.line } });
  lines.set(key, asked);
  // a lookup that failed or could not run is not kept: `gd` asks again, and says why
  const drop = (): void => void lines.delete(key);
  void asked.then((dto) => void (dto.problem && drop()), drop);
  return asked;
}

/** The names of a line that `gd` can follow to a definition: none when the lookup could not run, which the marks do not tell. */
async function followable(at: Place): Promise<Word[]> {
  try {
    const dto = await lineInfo(at);
    return dto.problem ? [] : dto.words.filter((w) => w.targets.length > 0);
  } catch {
    return [];
  }
}

/** The line the cursor of the keys is on, where the module reads code; null when it is on none. */
function cursorLine(): Line | null {
  const c = cursor.peek();
  const nav = linesNav();
  const el = c && nav ? nav.cursorElement(c) : null;
  const where = el && nav ? nav.placeOf(el) : null;
  const version = where ? versionOf(where.side, where.path) : null;
  return el && where && version ? { el, at: { ...version, line: where.line } } : null;
}

/** The name selected inside a line, when the selection is in it: a selection elsewhere is not looked at. */
function pickedIn(line: Line | null): string | null {
  const sel = window.getSelection();
  const picked = line && line.el.contains(sel?.anchorNode ?? null) ? selectedWord() : null;
  return picked && NAME.test(picked) ? picked : null;
}

// ---- the marks: one picture, drawn again whenever a part of it changes --------------------------------------------------

/** The names of the line of the cursor that `gd` can follow, as the lookup last answered for it: what is underlined there. */
let cursorNames: (Line & { names: string[] }) | null = null;

/** The name the pointer rests on, while the lookup has a definition for it: the one the keys act on as long as it rests there. */
let under: Shown | null = null;

/** The name last clicked, with the cursor as it was then: a cursor that moved by the keys since is what ends the click. */
let focus: (Shown & { cursor: Cursor | null }) | null = null;
let focusSeq = 0;
/** The focusSeq of a click whose answer is on its way: the cursor that the click itself moved must not end it. */
let focusPending = -1;

/**
 * Whether the line of the cursor is the line a name is on. In a diff of two columns a click on the old side's row
 * puts the cursor on the new side's row of the same line: it is that line all the same.
 */
const sameLine = (line: Line | null, s: Shown): boolean => line !== null && (line.el === s.row || (line.at.path === s.at.path && line.at.line === s.at.line));

/** Whether two names are the same one for the marks: the same word on the same line, on whichever side of a diff of two columns. */
const sameName = (a: Shown, b: Shown): boolean => a.word === b.word && (a.row === b.row || (a.at.path === b.at.path && a.at.line === b.at.line));

/** The name last clicked, while it is still the one: its line is on the page, and the cursor is where the click left it or found it. */
function clicked(): Shown | null {
  if (!focus || !focus.range.startContainer.isConnected) return null;
  // the click itself puts the cursor on the line of the name; in a preview, which has no cursor, the cursor stays where it was
  return cursor.peek() === focus.cursor || sameLine(cursorLine(), focus) ? focus : null;
}

function dropFocus(): void {
  focusSeq++;
  focusPending = -1;
  focus = null;
  paint();
}

/**
 * The marks as one picture. Marked strongly (a tint and a solid underline) is the one name the keys act on: the one
 * under the pointer while the lookup has a definition for it, else the one last clicked. Every other name of the
 * cursor line that `gd` can follow has a dotted underline; with no name marked strongly and one name to follow on that
 * line, that one has a solid underline and no tint.
 */
function paint(): void {
  const last = clicked();
  const target = under ?? last;
  const dotted: Range[] = [];
  const solid: Range[] = [];
  if (cursorNames) {
    // with nothing marked strongly and one name to follow, that name is the one gd goes to: underlined solid, not dotted
    const only = !target && cursorNames.names.length === 1;
    for (const name of cursorNames.names) {
      if (only) {
        solid.push(...occurrences(cursorNames.el, name));
        continue;
      }
      // a name marked strongly is not underlined too, at whichever of its places on the line, on either side of a
      // diff of two columns: the name may be clicked on the old side's row while the cursor is on the new side's
      if (target && sameLine(cursorNames, target) && target.word === name) continue;
      dotted.push(...occurrences(cursorNames.el, name));
    }
  }
  // the name last clicked steps back to an underline while the pointer rests on another name. The pointer may come
  // to rest on the name just clicked (the browser tells of a move under a pointer that stayed, once the click has
  // redrawn the line): that is the same name, and it stays the one marked strongly. A name of the cursor line is
  // underlined by the loop above already
  if (last && !(target && sameName(target, last)) && !dotted.some((r) => sameRange(r, last.range))) dotted.push(last.range);
  setMark("line", dotted);
  setMark("single", solid);
  setMark("focus", target ? [target.range] : []);
}

// ---- under the pointer -----------------------------------------------------------------------------------------------

let hovered: Shown | null = null;
let hoverSeq = 0;
/** What the lookup says of the name the pointer rests on; it answers null once the pointer has left it. */
let hoverAnswer: Promise<Word | null> | null = null;
let hoverAsk: ReturnType<typeof setTimeout> | undefined;
let hoverNote: ReturnType<typeof setTimeout> | undefined;

function leave(): void {
  hoverSeq++;
  clearTimeout(hoverAsk);
  clearTimeout(hoverNote);
  hovered = null;
  under = null;
  hoverAnswer = null;
  note(null);
  paint();
}

/**
 * The pointer rests on a name: after a pause the line is asked about, and the name is marked as the one the keys act
 * on when the lookup has a definition for it; after a moment the note beside it says where.
 */
function rest(p: Point): void {
  const next = shownAt(p);
  // the pointer is still on the name it came to: the answer on its way is the one to show
  if (hovered && next && hovered.row === next.row && sameRange(hovered.range, next.range)) return;
  leave();
  if (!next) return;
  hovered = next;
  const seq = hoverSeq;
  // a pointer crossing the code asks about nothing: the line is asked about when the pointer is still there
  const found = new Promise<Word | null>((resolve) => {
    hoverAsk = setTimeout(() => {
      if (seq !== hoverSeq) return resolve(null);
      void followable(next.at).then((words) => resolve(seq === hoverSeq ? (words.find((w) => w.name === next.word) ?? null) : null));
    }, PAUSE);
  });
  hoverAnswer = found;
  void found.then((word) => {
    if (!word) return;
    under = next;
    paint();
  });
  hoverNote = setTimeout(() => void found.then((word) => word && note({ name: word.name, where: `→ ${placeOf(word)}` }, next.range)), NOTE_AFTER);
}

// ---- the line of the cursor ------------------------------------------------------------------------------------------

let lineSeq = 0;

/** The line of the cursor: asked about after a pause, then underlined by what it has. A cursor running over lines asks about the one it stops on. */
function look(line: Line | null): void {
  const seq = ++lineSeq;
  // what was underlined on the line the cursor left goes at once
  cursorNames = null;
  paint();
  if (!line) return;
  setTimeout(() => {
    if (seq !== lineSeq) return;
    void followable(line.at).then((words) => {
      if (seq !== lineSeq) return;
      cursorNames = { el: line.el, at: line.at, names: words.map((w) => w.name) };
      paint();
    });
  }, PAUSE);
}

let settleSeq = 0;

/** The page draws the line of the cursor a frame or two after the cursor moved: it is looked for over a few. */
function settleLater(seq: number, tries: number): void {
  if (seq !== settleSeq) return;
  if (cursor.peek() && !cursorLine() && tries < 12) {
    requestAnimationFrame(() => settleLater(seq, tries + 1));
    return;
  }
  settle();
}

/** Looks at where the cursor is once the frame that followed the change is drawn. */
function afterFrame(): void {
  const seq = ++settleSeq;
  requestAnimationFrame(() => settleLater(seq, 0));
}

/** After the cursor or the page changed, once its frame is drawn: the marks follow where the cursor is now. */
function settle(): void {
  // a cursor that came to the line of the clicked name by that very click does not end the click, neither while
  // the answer to that click is on its way
  if (!clicked() && focusPending !== focusSeq) dropFocus();
  look(cursorLine());
}

// ---- what the keys and the pointer do ------------------------------------------------------------------------------

/**
 * The name the keys act on: the one under the pointer while the lookup has a definition for it, else the one last
 * clicked. Null when there is none, and the line of the cursor decides.
 */
async function target(): Promise<Shown | null> {
  // the pointer came onto its name a moment ago and the lookup is still on its way: a key pressed now waits for it
  if (hovered && hoverAnswer) await hoverAnswer;
  return under ?? clicked();
}

/** `gd`: the selected name, else the one under the pointer, else the one last clicked, else the names of the cursor line. */
async function go(): Promise<void> {
  const line = cursorLine();
  const picked = pickedIn(line);
  if (line && picked) return void follow(line.at, picked);
  // the name is followed wherever it is: in a preview too, which has no cursor of its own
  const name = await target();
  if (name) return void follow(name.at, name.word);
  if (!line) {
    notify("gd follows a name on a line of the Changes diff or of a thread's code, or one under the pointer", "info");
    return;
  }
  void follow(line.at, null);
}

const goFromCursor = (): void => void go();

/** `gu`: the same choice of a name, searched where it is used as a double-click searches it. */
async function uses(): Promise<void> {
  const line = cursorLine();
  const picked = pickedIn(line);
  if (picked) return void findUsages(picked);
  const name = await target();
  if (name) return void findUsages(name.word);
  if (!line) {
    notify("gu finds where a name is used: select one, rest the pointer on one, or put the cursor on a line of the Changes diff or of a thread's code", "info");
    return;
  }
  const words = await followable(line.at);
  if (!words.length) return void notify("no name on this line has a definition, so there is none to find the uses of", "info");
  const which = words.length === 1 ? words[0]! : await chooseName(words, line.at);
  if (which) findUsages(which.name);
}

const usagesFromCursor = (): void => void uses();

const pointOf = (e: MouseEvent | PointerEvent): Point => ({ clientX: e.clientX, clientY: e.clientY, path: e.composedPath() });

/**
 * Ctrl+click or Cmd+click on a name in code, wherever the page shows it (the preview's, a thread's or the Changes
 * page's) goes to its definition. A plain click on a name marks it as the one the keys act on when the pointer is on
 * no other, until another click, a move of the cursor by the keys, `Esc`, a jump or another page. A click on a name
 * is the module's alone; one anywhere else stays the page's.
 */
function onClick(e: MouseEvent): void {
  if (!on() || e.button !== 0 || e.altKey || e.shiftKey) return;
  const point = pointOf(e);
  const found = placeAt(point);
  const control = e.target instanceof Element && e.target.closest("a, button, input, textarea") !== null;
  if (!found || control) {
    if (!(e.ctrlKey || e.metaKey)) dropFocus();
    return;
  }
  if (e.ctrlKey || e.metaKey) {
    const sel = window.getSelection();
    const name = selectName(e, point.path, found.row) ?? (!hasCaret() && found.row.contains(sel?.anchorNode ?? null) ? selectedWord() : null);
    if (!name) return;
    e.preventDefault();
    e.stopPropagation();
    note(null);
    void follow(found.at, name);
    return;
  }
  leave();
  dropFocus();
  const next = shownAt(point);
  if (!next) return;
  const seq = focusSeq;
  const cursorThen = cursor.peek();
  focusPending = seq;
  void followable(next.at).then((words) => {
    if (seq !== focusSeq) return;
    focusPending = -1;
    if (!words.some((w) => w.name === next.word)) return;
    // the cursor moved by the keys while the answer was on its way: that ended the click, as any move does
    if (cursor.peek() !== cursorThen && !sameLine(cursorLine(), next)) return;
    focus = { ...next, cursor: cursorThen };
    paint();
  });
}

let frame = 0;
let pending: Point | null = null;

/** The pointer moved: looked at once a frame. The path is taken here: it does not outlive the event. */
function onPointerMove(e: PointerEvent): void {
  // the marks are the module's: with it off there is nothing under the pointer for them
  pending = !on() || e.pointerType === "touch" || e.buttons ? null : pointOf(e);
  if (!frame) {
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (pending) rest(pending);
      else leave();
    });
  }
}

function onKey(e: KeyboardEvent): void {
  // the note goes with any key: what it offers may no longer be what the reader is about
  note(null);
  if (!on()) return;
  if (e.key === "Escape") {
    leave();
    dropFocus();
  }
}

const def: KeyRow[] = [
  { id: "nav.def", keys: ["gd"], scope: "changes", modes: ["normal", "visual"], ui: "web", desc: "go to the definition of a name: the selected one, the one under the pointer, the one last clicked, or one of the line's" },
  { id: "nav.def", keys: ["gd"], scope: "code", modes: ["normal", "visual"], ui: "web", desc: "go to the definition of a name, at the step shown: the selected one, the one under the pointer, the one last clicked, or one of the line's" },
  { id: "nav.uses", keys: ["gu"], scope: "changes", modes: ["normal", "visual"], ui: "web", desc: "find where a name is used, in all files: the selected one, the one under the pointer, the one last clicked, or one of the line's" },
  { id: "nav.uses", keys: ["gu"], scope: "code", modes: ["normal", "visual"], ui: "web", desc: "find where a name is used, in all files, at the step shown: the selected one, the one under the pointer, the one last clicked, or one of the line's" },
];

export default {
  id: "nav",
  keys: def,
  actions: { "nav.def": goFromCursor, "nav.uses": usagesFromCursor },
  install: () => {
    installMarks();
    window.addEventListener("click", onClick, true);
    window.addEventListener("pointermove", onPointerMove, true);
    window.addEventListener("pointerdown", leave, true);
    // what is under the pointer moved with the code, and the note stayed where it was
    window.addEventListener("scroll", leave, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", leave);
    document.documentElement.addEventListener("mouseleave", leave);
    // The marks are the module's, and it can be switched off while the page is open: with it off, nothing is asked,
    // marked or waited for. (The effects live as long as the page does, and follow every move of the cursor.)
    effect(() => {
      if (!on()) return void (leave(), dropFocus(), look(null));
      // another page, another range of versions, another step of a thread, or the preview opened or closed: a
      // click does not survive a change of page
      void [route.value, compareData.value?.from.sha, compareData.value?.to.sha, peek.value, threadCode.value, onThreadPage.value];
      leave();
      dropFocus();
      // the cursor's line and the page's code are drawn after the change
      afterFrame();
    });
    effect(() => {
      if (!on()) return;
      void cursor.value;
      afterFrame();
    });
  },
} satisfies WebModule;
