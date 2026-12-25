import { useEffect, useMemo } from "preact/hooks";
import { Badge, Kbd } from "../components/Bits.tsx";
import { FileView } from "../components/Code.tsx";
import { hi, lo, NewHereBox, useNewThread } from "../components/NewThread.tsx";
import { ThreadMini } from "../components/ThreadMini.tsx";
import { useBlob } from "../components/useBlob.ts";
import { usePlacements } from "../components/usePlacements.ts";
import { currentGrepHit, grepHits, hoverThread, onThreadPage, peek, type Peek } from "../compare.ts";
import { peekLatest } from "../filerefs.ts";
import { jumpBack } from "../jumps.ts";
import { wrap } from "../state.ts";
import { peekView } from "../modules.tsx";

export function PeekBody({ p }: { p: Peek }) {
  const blob = useBlob(p.sha, p.path);
  const here = useNewThread("peek");
  const hits = grepHits.value;
  const cur = currentGrepHit.value;
  const mine = here.pending && here.pending.path === p.path && here.pending.sha === p.sha ? here.pending : null;
  const placed = usePlacements(p.sha, p.path);
  const hover = hoverThread.value;
  const marks = useMemo(
    () => [
      ...placed.map((t) => ({ side: "additions" as const, start: t.range.start, end: t.range.end, tag: t.threadId === hover ? "focus" : "thread" })),
      ...hits
        .filter((h) => h.path === p.path)
        .map((h) => ({ side: "additions" as const, start: h.line, end: h.line, tag: "hit", ranges: h.ranges, current: h === cur })),
      ...(p.end !== undefined ? [{ side: "additions" as const, start: p.line, end: p.end, tag: "linked" }] : []),
    ],
    [hits, cur, p.path, placed, hover, p.line, p.end],
  );
  type Anno = { kind: "thread" | "new"; id: number; state: string };
  const annotations = useMemo(
    (): { lineNumber: number; metadata: Anno }[] => [
      ...placed.map((t) => ({ lineNumber: t.range.end, metadata: { kind: "thread" as const, id: t.threadId, state: t.state } })),
      ...(mine ? [{ lineNumber: mine.end, metadata: { kind: "new" as const, id: 0, state: "" } }] : []),
    ],
    [placed, mine?.start, mine?.end],
  );
  const selected = useMemo(() => (mine ? { start: mine.start, end: mine.end } : null), [mine?.start, mine?.end]);
  const file = useMemo(() => (blob && blob !== "loading" && blob.contents !== null ? { name: p.path, contents: blob.contents } : null), [blob]);
  const focus = useMemo(() => ({ line: p.line, ...(p.end !== undefined ? { end: p.end } : {}) }), [p.line, p.end, p.path]);
  // where the conversation stands under the code, the preview can be off screen: its marked lines come into view
  useEffect(() => {
    if (p.end === undefined || !file) return;
    const mid = Math.round((p.line + p.end) / 2);
    let frame = 0;
    let tries = 0;
    const show = () => {
      const el = [...(document.querySelector(".peek diffs-container")?.shadowRoot?.querySelectorAll(`[data-content] > [data-line="${mid}"]`) ?? [])].pop();
      if (el) el.scrollIntoView({ block: "center", behavior: "instant" as ScrollBehavior });
      else if (tries++ < 20) frame = requestAnimationFrame(show);
    };
    frame = requestAnimationFrame(() => (frame = requestAnimationFrame(show)));
    return () => cancelAnimationFrame(frame);
  }, [file, p.line, p.end]);
  const own = peekView(p, placed);
  if (own) return own;
  if (blob === "loading") return <div class="note">loading…</div>;
  if (!file) return <div class="note">{p.path} is not a text file at {p.label}.</div>;
  return (
    <FileView
      file={file}
      wrap={wrap.value}
      marks={marks}
      selected={selected}
      annotations={annotations}
      renderAnnotation={(a) => (a.metadata.kind === "thread" ? <ThreadMini id={a.metadata.id} state={a.metadata.state} /> : mine ? <NewHereBox here={here} p={mine} /> : null)}
      onSelect={(r) => r && here.start({ path: p.path, side: "new", sha: p.sha, label: p.label, start: lo(r), end: hi(r), diffSide: null })}
      focus={focus}
    />
  );
}

export function PeekView() {
  const p = peek.value;
  if (!p) return null;
  return (
    <div class="peek">
      <div class="peek-head">
        <b class="path">{p.path}</b>
        <span class="subtle">
          {p.note ?? `at ${p.label}`}
          {p.end !== undefined ? ` · ${p.end > p.line ? `lines ${p.line}–${p.end}` : `line ${p.line}`}` : p.note ? "" : ` · line ${p.line}`}
          {onThreadPage.value || p.end !== undefined ? "" : " is outside this diff"}
        </span>
        {p.deleted ? <Badge tone="warn" title="the file is shown as it last was">the branch deletes this file</Badge> : null}
        {p.latest ? (
          <button class="btn ghost small peek-latest" title="the same lines in the latest version, where they are now" onClick={() => void peekLatest(p)}>
            in {p.latest.label}
          </button>
        ) : null}
        <span class="spacer" />
        <span class="hint">
          {onThreadPage.value ? "select lines to quote them in your reply or start a thread" : "select lines to comment"} · <Kbd>Esc</Kbd> {onThreadPage.value ? "back to the thread's code" : "back to the diff"}
        </span>
        <button class="btn ghost small" onClick={() => (p.jumped ? jumpBack() : (peek.value = null))}>close</button>
      </div>
      <PeekBody key={`${p.sha}:${p.path}`} p={p} />
    </div>
  );
}
