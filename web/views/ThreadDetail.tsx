import { replyDraftReady } from "../../src/ui/replies.ts";
import { parsePatchFiles, type FileDiffMetadata, type SelectedLineRange, type SelectionSide } from "@pierre/diffs";
import { signal } from "@preact/signals";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ThreadDetail as Detail, TimelineStepDto } from "../../src/core/types.ts";
import { api } from "../api.ts";
import { useBlob } from "../components/useBlob.ts";
import { ago, Badge, Kbd, rangeText, ThreadBadges, ThreadRef, StateBadge, whereText } from "../components/Bits.tsx";
import { DiffView } from "../components/Code.tsx";
import { AreaHint, textViewer, ThreadArea } from "../modules.tsx";
import { spansOf, type MdThread } from "../components/MarkdownView.tsx";
import {
  codeFocus,
  cursor,
  cursorLayer,
  cursorSpace,
  hoverThread,
  leaveCode,
  pendingLines,
  peek,
  setCursor,
  spotted,
  spotThread,
  threadCode,
  threadNav,
  visualAnchor,
  type CodeHandle,
  type CodeSide,
  type FileView,
} from "../compare.ts";
import { Composer } from "../components/Composer.tsx";
import { Conversation } from "../components/Conversation.tsx";
import { hi, lo, PendingBox } from "../components/NewThread.tsx";
import { askRestore, RESTORE_TITLE, restorable } from "../components/Restore.tsx";
import { openResolveWithMessage, RESOLVE_WITH_MESSAGE_TITLE, ResolveWithMessageBox } from "../components/ResolveWithMessage.tsx";
import { Splitter, widthOf } from "../components/Splitter.tsx";
import { Timeline } from "../components/Timeline.tsx";
import { ThreadMini } from "../components/ThreadMini.tsx";
import { usePlacements } from "../components/usePlacements.ts";
import { apply, openPeek, takeSpot } from "../jumps.ts";
import { swapped, toggleSwap } from "../layout.ts";
import { transition } from "../transition.ts";
import { latchNew, openAtComment, openAtNews } from "../msgs.ts";
import { stepThread, stepUnread } from "../../src/ui/nav.ts";
import { commentedLineChanges, contextPatch, filePatch, rangeWasReplaced, regionPatch } from "../../src/ui/region.ts";
import { snapshot, visibleBox, type Fade } from "../lib/fade.ts";
import { drawnLines } from "../lib/marks.ts";
import { threadMarks, type ThreadLines } from "../../src/ui/marks.ts";
import { CHUNK, expansionOf, hydrateSubset, NOTHING, revealedPatch, textLines, withSpan, type Reveal } from "../../src/ui/reveal.ts";
import { carry, type Cursor, type CursorFile, type LineRange, type NavBlock, type Seen, type Span } from "../../src/ui/cursor.ts";
import type { Side } from "../../src/ui/search.ts";
import { blocksInSight, linesInSight, stopElement } from "./anchor.ts";
import { clampStep, diffPair, missingThreadCode, replacementTransition } from "../../src/ui/timeline.ts";
import { threadStrip } from "../../src/ui/strip.ts";
import {
  codeMode,
  compareFocus,
  composerFocus,
  detail,
  diffBase,
  diffStyle,
  guard,
  lastCompare,
  link,
  notify,
  ordered,
  reloadAll,
  replyQuote,
  reviewId,
  route,
  selectedStep,
  threads,
  wrap,
} from "../state.ts";
import { PeekBody, PeekView } from "./Peek.tsx";

/** Pointing at a thread's card puts it in the spotlight. */
const hoverProps = (id: number) => ({
  onMouseEnter: () => (hoverThread.value = id),
  onMouseLeave: () => hoverThread.value === id && (hoverThread.value = null),
});

function Marker({ id, step, historical = false }: { id: number; step: TimelineStepDto; historical?: boolean }) {
  return (
    <div class={`anno-focus thread-marker${spotted.value?.id === id ? " spot" : ""}`} {...hoverProps(id)}>
      ▲ thread #{id} · {step.label} · {historical ? <Badge tone="muted">historical location</Badge> : <StateBadge state={step.state} label={step.index === 0 ? "written here" : step.state} />}
    </div>
  );
}

type Scope = "region" | "changes" | "file";

/** A Markdown file's code rendered or as code, kept while you step through the timeline and go from thread to thread. */
const mdView = signal<FileView | null>(null);

type Anno = { kind: "marker" | "new" | "thread"; id: number; state: string };

function hydrated(patch: string, key: string, oldFile: { name: string; contents: string }, newFile: { name: string; contents: string }): FileDiffMetadata | null {
  const fd = parsePatchFiles(patch, key)[0]?.files[0];
  if (!fd) return null;
  return hydrateSubset(fd, oldFile, newFile);
}

/** The box that scrolls the code: its column on a wide screen, else none (the page). */
function scrollerOf(el: Element): HTMLElement | null {
  let box = el.parentElement;
  while (box && !(box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
  return box;
}

/** The part of the screen a scroller shows. */
function viewOf(box: Element | null): { top: number; bottom: number } {
  const r = box ? box.getBoundingClientRect() : { top: 0, bottom: innerHeight };
  return { top: Math.max(0, r.top), bottom: Math.min(innerHeight, r.bottom) };
}

/** Brings the thread's blocks to the middle of the code, when asked or when they are out of sight. */
function reveal(host: HTMLElement | null, always: boolean): void {
  const el = host?.querySelector(".md-thread-focus");
  if (!host || !el) return;
  const view = viewOf(scrollerOf(host));
  const r = el.getBoundingClientRect();
  if (always || r.top < view.top || r.bottom > view.bottom) el.scrollIntoView({ block: "center", behavior: "instant" as ScrollBehavior });
}

/** Whether the thread's lines are off screen, which shows the button that brings them back. */
const rangeAway = signal(false);
/** Brings the code back to the thread's lines and puts them in the spotlight; false when the code does not show them. */
const backToCode: { current: (() => boolean) | null } = { current: null };

export function showThreadCode(): boolean {
  transition();
  if (!backToCode.current?.()) notify("the code shown here has no lines of this thread");
  return true;
}

const refOf = (s: TimelineStepDto) => (s.kind === "now" ? "now" : /^v\d+$/.test(s.label) ? s.label.slice(1) : s.sha);
const sideOf = (s: TimelineStepDto): CodeSide => ({ sha: s.sha, label: s.label, path: s.path!, ref: refOf(s) });

/** As many lines of context as a file can have: the whole file in one hunk. */
const ALL = Number.MAX_SAFE_INTEGER;

/** Half the code column on screen, for Ctrl+d / Ctrl+u. */
const halfScreen = (el: Element | null) => Math.min(innerHeight, el?.closest(".thread-code")?.clientHeight ?? innerHeight) / 2;

/**
 * The thread's code between two steps, with the Changes page's layer for comments: the cursor and its keys while the
 * code has the focus, a click or + on a line, a selection, and the same box under the lines.
 */
function CodeBlock({ d, from, to, history }: { d: Detail; from: TimelineStepDto; to: TimelineStepDto; history?: "deleted" | "unlocated" }) {
  const single = from.index === to.index;
  const [scope, setScope] = useState<Scope>("region");
  const [more, setMore] = useState(0);
  const oldBlob = useBlob(from.range && !single ? from.sha : null, from.path);
  const newBlob = useBlob(to.range ? to.sha : null, to.path);
  const original = d.timeline[0]!;
  const needsOriginal = !history && to.index > 0 && to.state === "changed" && to.method !== "whitespace";
  const originalBlob = useBlob(needsOriginal ? original.sha : null, original.path);
  const newText = newBlob === "loading" ? null : (newBlob?.contents ?? null);
  const oldText = single ? newText : oldBlob === "loading" ? null : (oldBlob?.contents ?? null);
  const replaced = useMemo(() => !!(needsOriginal && original.range && originalBlob && originalBlob !== "loading" && originalBlob.contents !== null && newText !== null &&
    rangeWasReplaced(originalBlob.contents, newText, original.range)), [needsOriginal, originalBlob, newText, original.range]);
  const markerSide: Side = replaced && !single ? "deletions" : "additions";
  const markerStep = replaced && !single ? from : to;
  const region = useMemo(
    () =>
      oldText !== null && newText !== null && from.path && to.path && to.range
        ? regionPatch({ path: from.path, text: oldText, range: from.range }, { path: to.path, text: newText, range: to.range }, 6 + more)
        : null,
    [oldText, newText, from.path, to.path, from.range?.start, from.range?.end, to.range?.start, to.range?.end, more],
  );
  const oldFile = useMemo(() => (oldText !== null && from.path ? { name: from.path, contents: oldText } : null), [oldText, from.path]);
  const newFile = useMemo(() => (newText !== null && to.path ? { name: to.path, contents: newText } : null), [newText, to.path]);
  const fileDiff = useMemo(
    () => {
      if (!region || !oldFile || !newFile) return null;
      const key = `region-${d.thread.id}-${from.sha}-${to.sha}-${more}`;
      return region.complete ? hydrated(region.patch, key, oldFile, newFile) : (parsePatchFiles(region.patch, key)[0]?.files[0] ?? null);
    },
    [region, oldFile, newFile],
  );
  // the wider scopes as a diff of their own, so the cursor walks every line they show
  const changes = useMemo(() => {
    if (scope !== "changes" || !oldFile || !newFile) return null;
    const patch = filePatch({ path: oldFile.name, text: oldFile.contents }, { path: newFile.name, text: newFile.contents });
    return patch ? hydrated(patch, `changes-${d.thread.id}-${from.sha}-${to.sha}`, oldFile, newFile) : null;
  }, [scope, oldFile, newFile]);
  const wholeFile = useMemo(() => {
    if (scope !== "file" || !oldFile || !newFile || !to.range) return null;
    const o = { path: oldFile.name, text: oldFile.contents };
    const n = { path: newFile.name, text: newFile.contents };
    const patch = (single ? null : filePatch(o, n, ALL)) ?? contextPatch(o, { ...n, range: to.range }, ALL);
    return hydrated(patch, `file-${d.thread.id}-${from.sha}-${to.sha}`, oldFile, newFile);
  }, [scope, oldFile, newFile, to.range?.start, to.range?.end]);

  const md = to.path ? textViewer(to.path) : null;
  const rendered = !!md && (mdView.value ?? md.text.view()) === "rendered";
  // a Markdown file: every change of it, and the lines its code and its rendered text show alike, the scope's and
  // those opened on the bars between them
  const [opened, setOpened] = useState<Reveal>(NOTHING);
  const whole = useMemo(() => {
    if (!md || oldText === null || newText === null || !from.path || !to.path) return null;
    const patch = single ? null : filePatch({ path: from.path, text: oldText }, { path: to.path, text: newText });
    return (patch ? parsePatchFiles(patch, `md-${d.thread.id}-${from.sha}-${to.sha}`)[0]?.files[0] : null) ?? { hunks: [] };
  }, [md, oldText, newText, from.path, to.path, single]);
  const shared = useMemo(() => {
    if (!whole || !oldFile || !newFile || !from.path || !to.path || scope === "file") return null;
    const base = scope === "region" ? (fileDiff ? spansOf(fileDiff.hunks) : null) : undefined;
    if (base === null) return null;
    const o = { path: from.path, text: oldFile.contents };
    const n = { path: to.path, text: newFile.contents };
    const patch = revealedPatch(o, n, whole.hunks, opened, base) ?? filePatch(o, n);
    return patch ? hydrated(patch, `md-${d.thread.id}-${from.sha}-${to.sha}-${scope}-${JSON.stringify(base)}-${JSON.stringify(opened)}`, oldFile, newFile) : null;
  }, [whole, oldFile, newFile, scope, fileDiff, opened]);
  const open = (span: Span | null) => span && setOpened((r) => withSpan(r, span));
  const mdHost = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  // a copy of the old view covers the switch and fades out once the new one is drawn
  const fade = useRef<Fade | null>(null);
  const toggle = () => {
    fade.current = body.current ? snapshot(visibleBox(body.current), [body.current]) : null;
    mdView.value = rendered ? "code" : "rendered";
  };
  useEffect(() => {
    const f = fade.current;
    fade.current = null;
    if (!f) return;
    const frame = requestAnimationFrame(() => requestAnimationFrame(f.go));
    return () => cancelAnimationFrame(frame);
  }, [rendered]);
  useEffect(() => {
    if (!rendered) return;
    const frame = requestAnimationFrame(() => reveal(mdHost.current, scope !== "region"));
    return () => cancelAnimationFrame(frame);
  }, [rendered, scope, !!whole]);

  const newest = d.timeline[d.timeline.length - 1]!;
  const drawn = shared ?? (scope === "region" ? fileDiff : scope === "changes" ? changes : wholeFile);
  const [stops, setStops] = useState<readonly NavBlock[] | null>(null);
  const file = useMemo((): CursorFile | null => (drawn ? { fd: drawn, collapsed: false, ...(rendered ? { blocks: stops ?? [] } : {}) } : null), [drawn, rendered, stops]);
  const toCode = useRef(false);

  // The cursor stays on its block, or its line, when the code is drawn anew: another scope or step, more lines, rendered or not.
  useEffect(() => {
    if (!file || !to.range || !from.path) return;
    const was = cursorSpace.peek();
    const c = cursor.peek();
    const a = visualAnchor.peek();
    threadCode.value = { file, old: sideOf(from), now: sideOf(to), thread: d.thread.id, newest: newest.sha, start: to.range.start };
    const space = cursorSpace.peek();
    if (c) cursor.value = carry(c, was, space, file.fd.name);
    if (a) visualAnchor.value = carry(a, was, space, file.fd.name);
    if (toCode.current && !rendered) {
      toCode.current = false;
      const frame = requestAnimationFrame(() => cursor.peek() && revealCursor(cursor.peek()!, "center"));
      return () => cancelAnimationFrame(frame);
    }
  }, [file, newest.sha]);

  const lineElement = (c: Cursor): Element | null => {
    const space = cursorSpace.peek();
    const block = c.row >= 0 ? space.block(c) : null;
    if (block) return stopElement(c.path, c.row, block.new ? "additions" : "deletions");
    const at = space.position(c);
    const host = body.current?.querySelector("diffs-container");
    return at && host ? (drawnLines(host).find((r) => r.at.some(([s, n]) => s === at.side && n === at.line))?.el ?? null) : null;
  };
  // the other way round: which side and line a drawn line of this code shows (a context line is both sides; the new one is named)
  const placeOf = (el: Element): { path: string; side: Side; line: number } | null => {
    const host = body.current?.querySelector("diffs-container");
    const at = host ? drawnLines(host).find((r) => r.el === el)?.at[0] : undefined;
    return at ? { path: threadCode.peek()?.file.fd.name ?? "", side: at[0], line: at[1] } : null;
  };
  const revealCursor = (c: Cursor, align: "nearest" | "center" = "nearest") => lineElement(c)?.scrollIntoView({ block: align, behavior: "instant" as ScrollBehavior });
  const inSight = (): Seen[] => {
    const el = body.current;
    const id = threadCode.peek()?.file.fd.name;
    if (!el || !id) return [];
    const scroller = el.closest(".thread-code") ?? el;
    const host = el.querySelector("diffs-container");
    return rendered ? blocksInSight(scroller, el, id, 0) : host ? linesInSight(scroller, host, id, cursorSpace.peek(), 0) : [];
  };
  const stepOf = (side: SelectionSide | undefined) => (side === "deletions" ? from : to);
  const startComment = (range: LineRange) => {
    pendingLines.value = { path: range.path, oldPath: from.path ?? range.path, range: { start: range.start, end: range.end, side: range.side } };
    codeFocus.value = true;
  };
  const submitComment = async (text: string, mode: "draft" | "now") => {
    const p = pendingLines.peek();
    const rid = reviewId.peek();
    const step = stepOf(p?.range.side);
    if (!p || rid === null || !step.path) return false;
    const lines = { start: lo(p.range), end: hi(p.range) };
    const t = await guard(api.addThread(rid, { path: step.path, ...lines, side: p.range.side === "deletions" ? "old" : "new", at: step.sha, body: text, draft: mode === "draft" }));
    if (!t) return false;
    pendingLines.value = null;
    notify(
      mode === "draft" ? `draft #${t.id} saved on ${step.path}:${rangeText(lines)} · the agent sees it after you submit the review` : `thread #${t.id} sent to the agent`,
      "info",
      { label: `open #${t.id}`, route: { name: "thread", id: t.id } },
    );
    await reloadAll();
  };
  const restoreLines = async (text: string) => {
    const p = pendingLines.peek();
    const step = stepOf(p?.range.side);
    const label = step.sha !== newest.sha ? restorable(step.label) : null;
    if (!p || !label || !step.path) return false;
    if (!(await askRestore({ from: label, path: step.path, start: lo(p.range), end: hi(p.range), thread: d.thread.id, body: text }))) return false;
    pendingLines.value = null;
    return true;
  };
  // half a screen from the cursor's block, by where the blocks are drawn
  const pageFrom = (c: Cursor, dir: 1 | -1): Cursor | null => {
    const start = c.row >= 0 && cursorSpace.peek().block(c) ? stopElement(c.path, c.row) : null;
    if (!start) return null;
    const goal = start.getBoundingClientRect().top + dir * halfScreen(body.current);
    const count = cursorSpace.peek().rows(0).length;
    let at = c.row;
    for (let k = c.row + dir; k >= 0 && k < count; k += dir) {
      const el = stopElement(c.path, k);
      if (!el) break;
      at = k;
      const top = el.getBoundingClientRect().top;
      if (dir === 1 ? top >= goal : top <= goal) break;
    }
    return at === c.row ? null : { path: c.path, row: at };
  };
  const showCode = (path: string, stop: number) => {
    cursor.value = { path, row: stop };
    codeFocus.value = true;
    toCode.current = true;
    if (rendered) toggle();
  };
  const latest = useRef({ revealCursor, lineElement, placeOf, inSight, startComment, submitComment, restoreLines, pageFrom, showCode });
  latest.current = { revealCursor, lineElement, placeOf, inSight, startComment, submitComment, restoreLines, pageFrom, showCode };
  useEffect(() => {
    if (!to.range || !to.path) return;
    const nav: CodeHandle = {
      revealCursor: (c, align) => latest.current.revealCursor(c, align),
      cursorElement: (c) => latest.current.lineElement(c),
      placeOf: (el) => latest.current.placeOf(el),
      inSight: () => latest.current.inSight(),
      startComment: (range) => latest.current.startComment(range),
      submitComment: (text, mode) => latest.current.submitComment(text, mode),
      restoreLines: (text) => latest.current.restoreLines(text),
      cancelComment: () => void (pendingLines.value = null),
      pageRows: () => Math.max(4, Math.floor(halfScreen(body.current) / 20)),
      pageFrom: (c, dir) => latest.current.pageFrom(c, dir),
      showCode: (path, stop) => latest.current.showCode(path, stop),
    };
    threadNav.current = nav;
    return () => {
      if (threadNav.current === nav) threadNav.current = null;
      pendingLines.value = null;
    };
  }, []);

  // The thread's lines (its blocks, rendered) as drawn, for going back to them and for the button that does it.
  const rangeElements = (): Element[] => {
    const range = replaced && !single ? from.range : replaced ? null : to.range;
    const host = body.current;
    if (!range || !host) return [];
    if (rendered) return [...host.querySelectorAll(`[data-threads~="${d.thread.id}"]`)];
    const code = host.querySelector("diffs-container");
    return code ? drawnLines(code).filter((r) => r.at.some(([s, n]) => s === markerSide && n >= range.start && n <= range.end)).map((r) => r.el) : [];
  };
  const backAfterDraw = useRef(false);
  const back = (): boolean => {
    const els = rangeElements();
    if (els.length === 0) {
      if (scope !== "changes" || !to.range) return false;
      // every change of the file may leave the thread's lines out: around the thread has them
      backAfterDraw.current = true;
      setScope("region");
      return true;
    }
    const box = body.current && scrollerOf(body.current);
    const view = viewOf(box);
    const top = els[0]!.getBoundingClientRect().top;
    const bottom = els[els.length - 1]!.getBoundingClientRect().bottom;
    const by = bottom - top > view.bottom - view.top - 80 ? top - view.top - 40 : (top + bottom - view.top - view.bottom) / 2;
    (box ?? window).scrollBy({ top: by, behavior: "instant" as ScrollBehavior });
    const at = cursorSpace.peek().locate(to.path!, markerSide, markerStep.range!.start);
    if (at) cursor.value = at;
    spotThread(d.thread.id);
    return true;
  };
  const place = useRef({ rangeElements, back });
  place.current = { rangeElements, back };
  useEffect(() => {
    if (!to.range) return;
    const own = () => place.current.back();
    backToCode.current = own;
    let frame = 0;
    const check = () => {
      frame = 0;
      const els = place.current.rangeElements();
      const view = viewOf(body.current && scrollerOf(body.current));
      rangeAway.value = !els.some((el) => {
        const r = el.getBoundingClientRect();
        return r.bottom > view.top && r.top < view.bottom;
      });
    };
    const soon = () => void (frame ||= requestAnimationFrame(check));
    document.addEventListener("scroll", soon, { capture: true, passive: true });
    window.addEventListener("resize", soon);
    // the code is also drawn anew without a scroll: another scope or step, more lines, rendered or not
    const timer = setInterval(soon, 1000);
    soon();
    return () => {
      if (backToCode.current === own) backToCode.current = null;
      document.removeEventListener("scroll", soon, { capture: true });
      window.removeEventListener("resize", soon);
      clearInterval(timer);
      cancelAnimationFrame(frame);
      rangeAway.value = false;
    };
  }, [!!to.range]);
  useEffect(() => {
    if (!backAfterDraw.current || scope !== "region" || !file) return;
    const frame = requestAnimationFrame(() => {
      if (place.current.rangeElements().length === 0) return;
      backAfterDraw.current = false;
      place.current.back();
    });
    return () => cancelAnimationFrame(frame);
  }, [file, scope, stops]);

  const p = pendingLines.value;
  const mine = p && p.path === to.path ? p : null;
  const mineSide: Side = mine?.range.side === "deletions" ? "deletions" : "additions";
  const toEnd = to.range?.end ?? 0;
  const shownHunks = shared ?? (scope === "region" ? fileDiff : null);
  const shownNew = shownHunks ? shownHunks.hunks.map((h) => [h.additionStart, h.additionStart + h.additionCount - 1] as const) : null;
  const others = usePlacements(to.range ? to.sha : null, to.path).filter(
    (x) => x.threadId !== d.thread.id && (!shownNew || shownNew.some(([a, b]) => x.range.end >= a && x.range.end <= b)),
  );
  const othersKey = others.map((x) => `${x.threadId}:${x.range.start}-${x.range.end}`).join(",");
  const annotations = useMemo(
    (): { side: "additions" | "deletions"; lineNumber: number; metadata: Anno }[] => [
      ...(replaced && single ? [] : [{ side: markerSide, lineNumber: markerStep.range?.end ?? toEnd, metadata: { kind: "marker" as const, id: d.thread.id, state: "" } }]),
      ...others.map((x) => ({ side: "additions" as const, lineNumber: x.range.end, metadata: { kind: "thread" as const, id: x.threadId, state: x.state as string } })),
      ...(mine ? [{ side: mineSide, lineNumber: hi(mine.range), metadata: { kind: "new" as const, id: 0, state: "" } }] : []),
    ],
    [toEnd, mine, othersKey, replaced, markerSide, markerStep],
  );
  const selected = useMemo(() => (mine ? { start: lo(mine.range), end: hi(mine.range), side: mineSide } : null), [mine]);
  const spot = spotted.value;
  const marks = useMemo(() => {
    const placed: ThreadLines[] = [
      ...(to.range && !replaced ? [{ threadId: d.thread.id, side: "additions" as const, range: to.range }] : []),
      ...(!single && from.range ? [{ threadId: d.thread.id, side: "deletions" as const, range: from.range }] : []),
      ...others.map((x) => ({ threadId: x.threadId, side: "additions" as const, range: x.range })),
    ];
    return [...threadMarks(placed, d.thread.id, spot), ...(history === "deleted" && to.range ? [{ side: "additions" as const, ...to.range, tag: "history-removed" }] : [])];
  }, [to.range?.start, to.range?.end, from.range?.start, from.range?.end, single, othersKey, spot?.id, spot?.flash, replaced, history]);
  const layer = codeFocus.value && to.path ? cursorLayer.value.get(to.path) : undefined;
  const shownMarks = useMemo(() => (layer ? [...marks, ...layer] : marks), [marks, layer]);

  if (!to.range || !to.path) return null;
  if (newBlob === "loading" || (!single && oldBlob === "loading") || (needsOriginal && originalBlob === "loading")) return <div class="note">loading…</div>;
  if (newText === null) return <div class="note">{to.path} is not a text file at {to.label}.</div>;

  const restoreFrom = single && to.sha !== newest.sha ? restorable(to.label) : null;
  const lines = `lines ${rangeText(to.range)}`;
  const label =
    scope === "file"
      ? single
        ? `The whole of ${to.path} at ${to.label}`
        : `The whole of ${to.path}, with ${region?.complete ? "the" : "every"} change${region?.complete ? "s" : ""} from ${from.label} to ${to.label}`
      : scope === "changes"
        ? `Every change in ${to.path} from ${from.label} to ${to.label}`
        : single
          ? to.index === 0
            ? `The commented ${lines} as they were at ${to.label}, when the thread started`
            : `The commented ${lines} at ${to.label}`
          : region?.kind === "changed"
            ? `How the commented ${lines} changed from ${from.label} to ${to.label}`
            : region?.kind === "nearby"
              ? `The commented ${lines} did not change from ${from.label} to ${to.label}; code next to them did`
              : `No change in or near the commented ${lines} from ${from.label} to ${to.label}`;
  const onSelect = (r: SelectedLineRange | null) => {
    if (!r) return;
    if (r.endSide && r.side && r.endSide !== r.side) {
      notify("select lines on one side of the diff: removed or added lines", "error");
      return;
    }
    const side = !single && r.side === "deletions" ? "deletions" : "additions";
    const at = cursorSpace.peek().locate(to.path!, side, hi(r));
    if (at) cursor.value = at;
    visualAnchor.value = null;
    startComment({ path: to.path!, side, start: lo(r), end: hi(r) });
  };
  const onLineClick = (line: number, side: SelectionSide) => {
    const c = cursorSpace.peek().locate(to.path!, single ? "additions" : side, line);
    if (c) setCursor(c, false);
  };
  const common = {
    diffStyle: single ? ("unified" as const) : diffStyle.value,
    wrap: wrap.value,
    selected,
    marks: shownMarks,
    annotations,
    renderAnnotation: (a: { metadata: Anno }) =>
      a.metadata.kind === "thread" ? <ThreadMini id={a.metadata.id} state={a.metadata.state} /> : a.metadata.kind === "new" && mine ? <PendingBox p={mine} /> : <Marker id={d.thread.id} step={markerStep} historical={!!history || replaced} />,
    onSelect,
    onLineClick,
  };
  const mdThreads: MdThread[] = [
    ...(!replaced ? [{ threadId: d.thread.id, side: "additions" as const, range: to.range, state: to.state }] : []),
    ...(!single && from.range ? [{ threadId: d.thread.id, side: "deletions" as const, range: from.range, state: from.state }] : []),
    ...others.map((x) => ({ threadId: x.threadId, side: "additions" as const, range: x.range, state: x.state })),
  ];
  const cardOf = (x: MdThread) => (x.threadId !== d.thread.id ? <ThreadMini id={x.threadId} state={x.state} /> : x.side === markerSide ? <Marker id={d.thread.id} step={markerStep} historical={!!history || replaced} /> : null);
  const expand = (hunk: number, direction: "up" | "down" | "both", count: number | undefined) =>
    open(shared ? expansionOf(shared.hunks, textLines(newText).lines.length, hunk, direction, count ?? CHUNK) : null);
  const scopes: [Scope, string][] = [
    ["region", "around the thread"],
    ...(!single && oldText !== newText ? ([["changes", "all changes in this file"]] as [Scope, string][]) : []),
    ["file", "whole file"],
  ];
  return (
    <>
      <div class="code-label">
        <span>{label}</span>
        <span class="spacer" />
        {restoreFrom ? (
          <button
            class="btn small restore-lines"
            title={`the thread's lines as they were in ${restoreFrom}: ${RESTORE_TITLE}`}
            onClick={() => void askRestore({ from: restoreFrom, path: to.path!, start: to.range!.start, end: to.range!.end, thread: d.thread.id })}
          >
            ↺ Restore as in {restoreFrom}
          </button>
        ) : null}
        {scope !== "region" ? null : region?.complete || md ? (
          <span class="hint">the ⋯ bars above and below show more lines</span>
        ) : (
          <button class="btn ghost small" title="other changes in this file are left out; this shows more of the code around the thread" onClick={() => setMore(more + 20)}>
            ↕ 20 more lines around
          </button>
        )}
        <span class="seg small">
          {scopes.map(([s, text]) => (
            <button class={scope === s ? "on" : ""} onClick={() => setScope(s)}>{text}</button>
          ))}
        </span>
        {md ? md.text.toggle({ rendered, onClick: toggle }) : null}
      </div>
      <div class={`thread-version-headings${single ? " single" : ""}`} aria-label="code versions">
        {!single ? <span data-side="old">− {from.label} · {from.index === 0 ? "original commented code" : "earlier version"}</span> : null}
        <span data-side={history || to.index === 0 ? "historical" : "new"}>{!single ? "+ " : ""}{to.label} · {history ? "historical code" : to.index === 0 ? "original commented code" : "selected version"}</span>
      </div>
      <div class="code-body" ref={body}>
      {rendered && md ? (
        whole && (scope === "file" || shared) ? (
          <div class={md.cssClass} ref={mdHost}>
            {md.text.draw({
              file: to.path,
              fd: whole,
              old: single ? { sha: to.sha, path: to.path, label: to.label } : { sha: from.sha, path: from.path!, label: from.label },
              now: { sha: to.sha, path: to.path, label: to.label },
              split: !single && diffStyle.value === "split",
              threads: mdThreads,
              shown: shared ? spansOf(shared.hunks) : null,
              onReveal: open,
              cardOf,
              live: true,
              onStops: setStops,
            })}
          </div>
        ) : (
          <div class="note">loading…</div>
        )
      ) : drawn ? (
        <DiffView {...common} fileDiff={drawn} onExpand={shared ? expand : undefined} focus={scope === "file" ? { line: to.range.start, side: "additions" } : undefined} />
      ) : (
        <div class="note">loading…</div>
      )}
      </div>
    </>
  );
}

function MissingCode({ d, from, to }: { d: Detail; from: TimelineStepDto; to: TimelineStepDto }) {
  const missing = missingThreadCode(d, to.index);
  if (!missing) return null;
  const source = from.range && from.path ? from : missing.previous;
  return <>
    <div class="thread-code-absent" data-code-state={missing.kind}>
      <b>{to.label} · selected version</b>
      <p>{missing.kind === "deleted" ? missing.at.reason === "file-deleted" ? "This file is absent from the selected version." : "The commented lines are absent from the selected version." : "There is no reliable location for this thread in the selected version."}</p>
    </div>
    {source.range && source.path ? <section class={`historical-code ${missing.kind}`} aria-label={`Historical code at ${source.label}`}>
      <h4>History · {source.label} · {missing.kind === "deleted" ? "before deletion" : "earlier location"}</h4>
      <p class="note">These line numbers belong to {source.label}, not {to.label}.</p>
      <CodeBlock key={`${source.index}-${missing.kind}`} d={d} from={source} to={source} history={missing.kind} />
    </section> : null}
  </>;
}

/** A current-version view never substitutes a historical snapshot when the thread lost its location. */
function CurrentCode({ d, step }: { d: Detail; step: TimelineStepDto }) {
  const path = step.path ?? missingThreadCode(d, step.index)?.previous.path ?? d.thread.path;
  const blob = useBlob(step.sha, path);
  const [siblings, setSiblings] = useState<string[] | null | "error">(null);
  useEffect(() => {
    if (!blob || blob === "loading" || blob.exists) return;
    let live = true;
    const folder = path.slice(0, path.lastIndexOf("/") + 1);
    void api.files(step.sha).then(
      (r) => { if (live) setSiblings(r.paths ? r.paths.filter((p) => p !== path && p.startsWith(folder) && !p.slice(folder.length).includes("/")).sort() : "error"); },
      () => { if (live) setSiblings("error"); },
    );
    return () => { live = false; };
  }, [step.sha, path, blob]);
  if (blob === "loading") return <div class="note">loading current code…</div>;
  if (!blob) return <div class="note">Could not load {path} at {step.label}.</div>;
  return <div class="thread-current-code" data-current-code={blob.exists ? "file" : "absent"}>
    <div class="thread-code-absent">
      <b>{step.label} · selected version</b>
      <p class="path">{path}</p>
      <p>{blob.exists ? "This is the file at the selected version. The comment has no reliable location in it." : "This file does not exist in the selected version."}</p>
    </div>
    {blob.exists ? <PeekBody key={`${step.sha}:${path}`} p={{ sha: step.sha, path, label: step.label, line: 1 }} /> : <div class="thread-current-files">
      <b>Current files in the same folder</b>
      {siblings === null ? <p class="note">loading files…</p> : siblings === "error" ? <p class="note">Could not load the file list.</p> : siblings.length === 0 ? <p class="note">No files remain in this folder.</p> : <ul>{siblings.map((p) => <li key={p}><button class="link path" title={p} onClick={() => openPeek({ sha: step.sha, path: p, label: step.label, line: 1, jumped: true })}>{p.slice(p.lastIndexOf("/") + 1)}</button></li>)}</ul>}
    </div>}
  </div>;
}

type RemovalPair = { from: TimelineStepDto; to: TimelineStepDto };

function RemovalLinks({ pair, compareWith }: { pair: RemovalPair | null; compareWith?: string }) {
  return <div class="thread-code-links">
    <button class="link" data-code-action="current" onClick={() => { peek.value = null; selectedStep.value = null; codeMode.value = "now"; }}>View current code</button>
    {pair ? <button class="link" data-code-action="removal" onClick={() => { peek.value = null; selectedStep.value = pair.to.index; diffBase.value = "prev"; codeMode.value = "diff"; }}>See removal: {pair.from.label} → {pair.to.label}</button> : null}
    {compareWith ? <button class="link" data-code-action="compare" onClick={() => { peek.value = null; diffBase.value = "then"; codeMode.value = "diff"; }}>Compare with {compareWith}</button> : null}
  </div>;
}

/** Keep code changes beside the discussion; neither partial nor complete removal resolves a thread. */
function CodeNotice({ d, step }: { d: Detail; step: TimelineStepDto }) {
  const first = d.timeline[0]!;
  const missing = missingThreadCode(d, step.index);
  const inspect = !missing && step.index > 0;
  const original = useBlob(inspect ? first.sha : null, first.path);
  const current = useBlob(inspect ? step.sha : null, step.path);
  const oldText = original && original !== "loading" ? original.contents : null;
  const newText = current && current !== "loading" ? current.contents : null;
  const changes = useMemo(() => inspect && oldText !== null && newText !== null && first.range && step.range
    ? commentedLineChanges(oldText, newText, first.range, step.range) : null, [inspect, oldText, newText, first.range, step.range]);
  const partial = !!changes && changes.changed < changes.total && (changes.changed > 0 || changes.added > 0);
  const replaced = inspect && !partial && oldText !== null && newText !== null && !!first.range && rangeWasReplaced(oldText, newText, first.range);
  const key = `${d.thread.id}:${d.timeline.slice(0, step.index + 1).map((s) => `${s.sha}:${s.path}`).join("|")}`;
  const [found, setFound] = useState<{ key: string; pair: RemovalPair | null } | null>(null);
  useEffect(() => {
    if (!replaced) return;
    let live = true;
    void Promise.all(d.timeline.slice(0, step.index + 1).map((s) => s.path ? api.blob(s.sha, s.path).then((b) => b.contents, () => undefined) : undefined))
      .then((contents) => { if (live) setFound({ key, pair: replacementTransition(d, step.index, contents) }); });
    return () => { live = false; };
  }, [key, replaced]);
  const kind = missing?.kind ?? (partial ? "partial" : replaced ? "replaced" : null);
  const notice = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = notice.current;
    const pane = el?.parentElement;
    if (!el || !pane) return;
    const measure = () => pane.style.setProperty("--code-notice-height", `${el.getBoundingClientRect().height}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => { observer.disconnect(); pane.style.removeProperty("--code-notice-height"); };
  }, [kind]);
  if (!kind) return null;
  const revision = step.kind === "now" ? "the current revision" : step.label;
  const pair = missing?.kind === "deleted"
    ? missing.at.index > 0 && missing.previous.index === missing.at.index - 1 ? { from: missing.previous, to: missing.at } : null
    : replaced && found?.key === key ? found.pair : null;
  const partialText = changes ? changes.changed === 0
    ? `All ${changes.total} original lines remain; ${changes.added} new ${changes.added === 1 ? "line was" : "lines were"} added. `
    : `${changes.changed} of ${changes.total} original lines changed or removed; ${changes.total - changes.changed} remain unchanged. ` : "";
  return <div class={`thread-code-notice ${kind}`} role="status" data-code-state={kind} ref={notice}>
    <strong>{kind === "partial" ? `The commented range has changed in ${revision}.` : kind === "unlocated" ? `Cannot locate the commented code in ${revision}.` : `${missing?.at.reason === "file-deleted" ? "This file" : "The commented code"} is no longer present in ${revision}.`}</strong>
    <p>{kind === "partial" ? partialText : kind === "unlocated" ? "Deletion is not confirmed. " : replaced ? "The original commented lines were removed and replaced with different code. " : ""}{d.thread.status === "open" ? "The discussion is still open." : "The discussion is resolved."}</p>
    <RemovalLinks pair={pair} compareWith={partial ? first.label : undefined} />
  </div>;
}

function CodeArea({ d }: { d: Detail }) {
  const sel = clampStep(d, selectedStep.value);
  const mode = codeMode.value;
  const step = d.timeline[sel]!;
  const pair = diffPair(d, sel, diffBase.value);
  const first = d.timeline[0]!;
  const missing = missingThreadCode(d, sel);
  const [from, to] = mode === "diff" && pair ? [pair.from, pair.to] : mode === "now" ? [step, step] : [first, first];
  const area = useRef<HTMLDivElement>(null);
  // A click or a focused field in the lines or the rendered text puts the keys on the code, one outside the code
  // column takes them back; the tabs and the line above the code leave them where they are.
  useEffect(() => {
    const follow = (e: Event) => {
      const el = e.target instanceof Element ? e.target : null;
      if (!el || !area.current?.contains(el)) leaveCode();
      else if (el.closest(".code-body")) codeFocus.value = true;
    };
    window.addEventListener("pointerdown", follow, true);
    window.addEventListener("focusin", follow, true);
    return () => {
      window.removeEventListener("pointerdown", follow, true);
      window.removeEventListener("focusin", follow, true);
    };
  }, []);
  const focused = codeFocus.value;
  return (
    <div class={`code-area${focused ? " code-focus" : ""}`} ref={area}>
      <div class="code-tabs">
        <div class="seg">
          {(["diff", "then", "now"] as const).map((m) => (
            <button class={mode === m ? "on" : ""} onClick={() => (codeMode.value = m)} title="t cycles">
              {m === "diff" ? "Diff" : m === "then" ? `Then (${first.label})` : `At ${step.label}`}
            </button>
          ))}
        </div>
        {mode === "diff" && sel > 1 ? (
          <div class="seg" title="p toggles">
            <button class={diffBase.value === "then" ? "on" : ""} onClick={() => (diffBase.value = "then")}>vs then</button>
            <button class={diffBase.value === "prev" ? "on" : ""} onClick={() => (diffBase.value = "prev")}>vs previous step</button>
          </div>
        ) : null}
        {d.thread.region ? (
          <AreaHint />
        ) : (
          <>
            <span class="hint keep-height">
              <span class={focused ? "" : "off"}>
                in the code: <Kbd>j</Kbd> <Kbd>k</Kbd> · <Kbd>V</Kbd> select · <Kbd>i</Kbd> comment · <Kbd>Esc</Kbd> leaves
              </span>
              <span class={focused ? "off" : ""}>
                click a line or + to comment, or <Kbd>V</Kbd> <Kbd>i</Kbd> · double-click a name: find usages
              </span>
            </span>
            <span class="spacer" />
            <button class={`btn ghost small${wrap.value ? " on" : ""}`} title="w" onClick={() => (wrap.value = !wrap.value)}>wrap</button>
            <button class="btn ghost small" onClick={() => (diffStyle.value = diffStyle.value === "split" ? "unified" : "split")}>
              {diffStyle.value === "split" ? "unified" : "split"}
            </button>
          </>
        )}
      </div>
      {d.thread.region ? <ThreadArea key={`${from.index}-${to.index}`} d={d} from={from} to={to} /> : mode === "now" && missing
        ? <CurrentCode key={`${step.index}:${step.sha}`} d={d} step={step} /> : !to.range || !to.path
        ? <MissingCode key={`${from.index}-${to.index}`} d={d} from={from} to={to} />
        : missing ? <section class={`historical-code ${missing.kind}`} aria-label={`Historical code at ${to.label}`}>
          <h4>History · {to.label}</h4>
          <CodeBlock key={`${from.index}-${to.index}`} d={d} from={from} to={to} history={missing.kind} />
        </section> : <CodeBlock key={`${from.index}-${to.index}`} d={d} from={from} to={to} />}
    </div>
  );
}

export async function resolveCurrent(reason: "fixed" | "wontfix" | "answered" | null): Promise<void> {
  const d = detail.value;
  const rid = reviewId.value;
  if (!d || rid === null || d.thread.draft) return;
  if (await guard(api.resolve(rid, d.thread.id, reason))) {
    notify(d.thread.status === "resolved" ? `#${d.thread.id}: reason ${reason ?? "cleared"}` : `resolved #${d.thread.id} · X reopens it`);
    await reloadAll();
  }
}

export async function reopenCurrent(): Promise<void> {
  const d = detail.value;
  const rid = reviewId.value;
  if (!d || rid === null) return;
  if (await guard(api.reopen(rid, d.thread.id))) await reloadAll();
}

export async function openExternal(): Promise<void> {
  const d = detail.value;
  const rid = reviewId.value;
  if (!d || rid === null) return;
  const r = await guard(api.action(rid, "editor.open", { thread: d.thread.id }));
  if (!r) return;
  if (r.launched) {
    notify("opened in the editor");
    return;
  }
  try {
    await navigator.clipboard.writeText(r.command);
    notify(`copied: ${r.command}`);
  } catch {
    notify(r.command);
  }
}

function StateStrip({ d }: { d: Detail }) {
  const st = threadStrip(d);
  if (!st) return null;
  if (st.kind === "draft") return <div class="state-strip draft">Draft thread: the agent sees it after you submit the review (<Kbd>S</Kbd>).</div>;
  if (st.kind === "settles") {
    return <div class="state-strip draft">Your message resolves this thread when you submit the review (<Kbd>S</Kbd>); the agent then does as it says, without asking again.</div>;
  }
  if (st.kind === "resolved") {
    return (
      <div class="state-strip resolved">
        <b>✓ Resolved</b>
        {st.reason ? <> · {st.reason}</> : null}
        {st.by ? <> · by {st.by}</> : null}
        {st.at ? <span title={st.at}> · {ago(st.at)}</span> : null}
        <span class="spacer" />
        <button class="btn small" onClick={() => void reopenCurrent()}>Reopen <Kbd>X</Kbd></button>
      </div>
    );
  }
  if (st.kind === "waiting") {
    return (
      <div class="state-strip waiting">
        Waiting for the agent: it has your last message.
        {st.myDraft ? <> Your newer reply is a draft: it goes out when you submit the review (<Kbd>S</Kbd>).</> : null}
      </div>
    );
  }
  return (
    <div class={`state-strip ${replyDraftReady(d.thread) ? "draft" : "turn"} intent-${st.intent ?? "none"}`}>
      <b>{replyDraftReady(d.thread) ? "Reply drafted." : "Your turn."}</b> {st.wait}
      {st.refs.length ? (
        <>
          {" "}It refers to{" "}
          {st.refs.map((id, i) => (
            <>
              {i ? ", " : ""}
              <ThreadRef id={id}>#{id}</ThreadRef>
            </>
          ))}.
        </>
      ) : null}
      {st.since ? <span class="warn-text"> ⚠ The commented lines are the same as at {st.since}: the fix may be elsewhere, or not made yet.</span> : null}
      {st.myDraft ? d.thread.replyDraft?.state === "outdated" ? <> Your saved draft predates newer activity: review it before sending.</> : <> Your reply is a draft: submit the review (<Kbd>S</Kbd>) to send it.</> : null}
    </div>
  );
}

/** The thread's card over its messages: pointing at it marks the thread's lines, and its button brings them back in view. */
function ThreadPlace({ d }: { d: Detail }) {
  const t = d.thread;
  const path = t.anchor.path ?? t.path;
  return (
    <div class={`thread-place${spotted.value?.id === t.id ? " spot" : ""}`} {...hoverProps(t.id)}>
      <b>#{t.id}</b>
      <span class="path" title={path}>{path.split("/").pop()}{t.anchor.range ? `:${rangeText(t.anchor.range)}` : ` · originally L${rangeText(t.range)} at ${d.timeline[0]!.label}`}</span>
      <span class="spacer" />
      {rangeAway.value ? (
        <button class="btn small to-code" title="the thread's lines in the code, marked" onClick={() => void showThreadCode()}>
          ↩ to the code <Kbd>gt</Kbd>
        </button>
      ) : null}
    </div>
  );
}

export function ThreadDetailView({ id }: { id: number }) {
  const d = detail.value;
  const rid = reviewId.value;
  const root = useRef<HTMLDivElement>(null);
  const msgs = useRef<HTMLDivElement>(null);
  const r = route.value;
  const comment = r.name === "thread" && r.id === id ? r.comment : undefined;
  const hasComment = comment !== undefined && !!d?.comments.some((c) => c.id === comment);

  useEffect(() => {
    compareFocus.value = id;
    hoverThread.value = null;
  }, [id]);

  useEffect(() => {
    if (!d || d.thread.id !== id) return;
    latchNew(d);
    const spot = takeSpot(location.hash);
    if (spot) apply(spot);
    if (comment !== undefined && !hasComment) notify(`message #${comment} is not available in this thread`, "error");
    let second = 0;
    let stop: (() => void) | undefined;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        if (comment !== undefined && hasComment) stop = openAtComment(comment);
        else if (!spot || d.comments.some((c) => c.unread)) stop = openAtNews();
      });
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
      stop?.();
    };
  }, [id, d?.thread.id, comment, hasComment]);

  useEffect(() => {
    if (!d || d.thread.id !== id || !d.thread.unread || rid === null) return;
    const timer = setTimeout(async () => {
      await guard(api.read(rid, id));
      threads.value = threads.value.map((t) => (t.id === id ? { ...t, unread: false } : t));
      const cur = detail.value;
      if (cur && cur.thread.id === id) detail.value = { ...cur, thread: { ...cur.thread, unread: false } };
    }, 800);
    return () => clearTimeout(timer);
  }, [d?.thread.id, d?.thread.unread]);

  if (!d || d.thread.id !== id) return <div class="empty">loading thread #{id}…</div>;
  const t = d.thread;
  const sel = clampStep(d, selectedStep.value);
  const prev = stepThread(ordered.value, t.id, -1);
  const next = stepThread(ordered.value, t.id, 1);
  const unread = stepUnread(ordered.value, t.id, 1);
  const back = lastCompare.value ? { name: "compare" as const, ...lastCompare.value } : { name: "home" as const };
  const msgsW = widthOf("msgs");
  const left = swapped("thread");

  return (
    <div class={`detail${t.status === "resolved" ? " resolved" : ""}${left ? " msgs-left" : ""}`} ref={root} style={msgsW ? `--msgs-w: ${msgsW}px` : ""}>
      <div class="detail-head">
        <h2>
          <span class="tid">#{t.id}</span> <span class="path">{t.anchor.path ?? t.path}</span>
          <span class="line">{t.region ? ` · ${whereText(t)}` : t.anchor.range ? `:${rangeText(t.anchor.range)}` : ` · originally L${rangeText(t.range)} at ${d.timeline[0]!.label}`}</span>
        </h2>
        <div class="head-badges">
          <ThreadBadges t={t} />
          {t.anchor.path && t.anchor.path !== t.path ? <Badge tone="info">was {t.path}</Badge> : null}
          <Badge tone="muted">written on {d.timeline[0]!.label}</Badge>
        </div>
        <div class="head-actions">
          {t.status === "open" ? (
            <>
              <button class="btn small" disabled={t.draft} onClick={() => void resolveCurrent(null)} title="x">Resolve</button>
              <button class="btn small resolve-msg" disabled={t.draft} onClick={() => openResolveWithMessage(d)} title={RESOLVE_WITH_MESSAGE_TITLE}>Resolve with message</button>
            </>
          ) : (
            <>
              <select
                title="optional: why it was closed (shown as a badge, and in `stet threads list` for the agent)"
                value={t.resolveReason ?? ""}
                onChange={(e) => {
                  (e.target as HTMLElement).blur();
                  void resolveCurrent(((e.target as HTMLSelectElement).value || null) as "fixed" | "wontfix" | "answered" | null);
                }}
              >
                <option value="">no reason</option>
                <option value="fixed">fixed</option>
                <option value="wontfix">won't fix</option>
                <option value="answered">answered</option>
                {t.resolveReason === "go" ? <option value="go" disabled>go: your message</option> : null}
              </select>
              <button class="btn small" onClick={() => void reopenCurrent()} title="X">Reopen</button>
            </>
          )}
          <button class="btn ghost small" onClick={() => void openExternal()} title="e">Editor</button>
          <a class="btn ghost small" title="Esc" {...link(back)}>Back to the changes</a>
        </div>
        <div class="thread-nav">
          {prev !== null && prev !== t.id ? <a class="btn ghost small" {...link({ name: "thread", id: prev })}>‹ prev <Kbd>k</Kbd></a> : <button class="btn ghost small" disabled>‹ prev <Kbd>k</Kbd></button>}
          {next !== null && next !== t.id ? <a class="btn ghost small" {...link({ name: "thread", id: next })}>next <Kbd>j</Kbd> ›</a> : <button class="btn ghost small" disabled>next <Kbd>j</Kbd> ›</button>}
          {unread !== null ? <a class="btn ghost small" {...link({ name: "thread", id: unread })}>next unread <Kbd>n</Kbd></a> : <button class="btn ghost small" disabled>next unread <Kbd>n</Kbd></button>}
          <span class="hint">
            <Kbd>[</Kbd> <Kbd>]</Kbd> timeline step · <Kbd>t</Kbd> diff / then / at step · <Kbd>gt</Kbd> to its lines · <Kbd>r</Kbd> reply · <Kbd>x</Kbd> resolve · <Kbd>/</Kbd> search files · <Kbd>Ctrl+O</Kbd> jump back · <Kbd>Esc</Kbd> back
          </span>
        </div>
      </div>
      <StateStrip d={d} />
      <div class="thread-code">
        <Timeline detail={d} selected={sel} onSelect={(i) => (selectedStep.value = i)} />
        <CodeArea key={t.id} d={d} />
        <PeekView />
      </div>
      <Splitter
        id="msgs"
        kind="msgs-splitter"
        target={() => msgs.current}
        grows={left ? "right" : "left"}
        min={300}
        max={() => Math.max(320, (root.current?.clientWidth ?? 1200) - 420)}
        swap={{ title: `conversation to the ${left ? "right" : "left"} of the code · Space u l`, run: () => toggleSwap("thread") }}
      />
      <div class="thread-msgs" ref={msgs}>
        {!t.region ? <CodeNotice key={`${t.id}:${d.timeline[sel]!.index}:${d.timeline[sel]!.sha}:${d.timeline[sel]!.path}`} d={d} step={d.timeline[sel]!} /> : null}
        {t.region ? null : <ThreadPlace d={d} />}
        <Conversation detail={d} />
        <ResolveWithMessageBox d={d} />
        <Composer
          key={`reply-${t.id}`}
          storageKey={`reply:${rid}:${t.id}`}
          focusSignal={composerFocus.value}
          append={replyQuote.value}
          placeholder={t.draft ? "Add to this draft thread…" : "Reply to the thread…  (r)"}
          onSubmit={async (body, mode) => {
            if (rid === null) return false;
            const r = await guard(api.reply(rid, t.id, { body, draft: mode === "draft" }));
            if (!r) return false;
            notify(mode === "draft" ? "draft reply saved · the agent sees it after you submit the review" : "reply sent to the agent");
            await reloadAll();
          }}
        />
      </div>
    </div>
  );
}
