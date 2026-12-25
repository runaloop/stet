import MarkdownIt from "markdown-it";
import type { ComponentChildren } from "preact";
import type { AnchorState, Intent, ThreadSummary } from "../../src/core/types.ts";
import { needsReviewerReply, replyDraftLabel } from "../../src/ui/replies.ts";
import { stateTone } from "../../src/ui/timeline.ts";
import { areaText } from "../../src/core/media.ts";
import type { Round } from "../../src/ui/versions.ts";
import { THREAD_REF } from "../../src/ui/strip.ts";
import { fileRefs, type FileRef } from "../../src/ui/filerefs.ts";
import { clipBox } from "../lib/fade.ts";
import { diagramFences } from "../lib/message-diagrams.ts";
import { link, threads } from "../state.ts";
import { MessageDiagram } from "./MessageDiagram.tsx";

export function Badge({ tone = "muted", children, title }: { tone?: string; children: ComponentChildren; title?: string }) {
  return <span class={`badge badge-${tone}`} title={title}>{children}</span>;
}

export function StateBadge({ state, label }: { state: AnchorState; label?: string }) {
  if (state === "ok" && !label) return null;
  const titles: Record<AnchorState, string> = {
    ok: "the commented code is unchanged",
    moved: "same code, now at other lines",
    changed: "the commented code was edited",
    outdated: "the commented code has no reliable location in this version; it may be deleted or no longer recognizable",
  };
  return <Badge tone={stateTone(state)} title={titles[state]}>{label ?? state}</Badge>;
}

export function IntentBadge({ intent }: { intent: Intent | null }) {
  if (!intent) return null;
  const tone = intent === "fixed" ? "ok" : intent === "disagree" ? "bad" : intent === "question" ? "warn" : "info";
  return <Badge tone={tone}>{intent}</Badge>;
}

export function ReplyDraftBadge({ t }: { t: ThreadSummary }) {
  const label = replyDraftLabel(t);
  return label ? <Badge tone="warn" title={`${t.replyDraft!.count} saved reply draft${t.replyDraft!.count === 1 ? "" : "s"}; not sent to the agent${t.replyDraft!.state === "outdated" ? "; newer activity: review your drafts before sending" : "; submit the review to send"}`}>{label}</Badge> : null;
}

export function ThreadBadges({ t }: { t: ThreadSummary }) {
  return (
    <>
      {t.draft ? <Badge tone="warn">draft</Badge> : null}
      {t.status === "resolved" ? <Badge tone="ok">✓ resolved{t.resolveReason ? `: ${t.resolveReason}` : ""}</Badge> : null}
      <StateBadge state={t.anchor.state} />
      <ReplyDraftBadge t={t} />
      {needsReviewerReply(t) ? <Badge tone="accent">your turn</Badge> : null}
      {t.status === "open" && t.needsReply === "agent" && !t.draft ? <Badge tone="muted">agent's turn</Badge> : null}
    </>
  );
}

export function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export function rangeText(r: { start: number; end: number } | null): string {
  if (!r) return "—";
  return r.start === r.end ? `${r.start}` : `${r.start}–${r.end}`;
}

/** `L12–14`, or `area 50×75` for a thread on an image. */
export function whereText(t: ThreadSummary): string {
  return t.region ? areaText(t.region) : `L${rangeText(t.anchor.range ?? t.range)}`;
}

/** A link's hover card where it can be seen: under the link, above it when there is more room there, moved off a side edge. */
export function placeCard(e: Event): void {
  const host = e.currentTarget as HTMLElement;
  const card = host.querySelector<HTMLElement>(":scope > .tref-card");
  if (!card) return;
  card.classList.remove("tref-up");
  card.style.removeProperty("left");
  const room = clipBox(host);
  const at = host.getBoundingClientRect();
  const c = card.getBoundingClientRect();
  if (c.bottom > room.bottom - 6 && at.top - room.top > room.bottom - at.bottom) card.classList.add("tref-up");
  const shift = Math.max(room.left + 6 - c.left, Math.min(0, room.right - 6 - c.right));
  if (shift) card.style.left = `${Math.round(shift)}px`;
}

export function ThreadRef({ id, children }: { id: number; children: ComponentChildren }) {
  const t = threads.value.find((x) => x.id === id);
  if (!t) return <>{children}</>;
  return (
    <span class="tref" onMouseEnter={placeCard} onFocusIn={placeCard}>
      <a {...link({ name: "thread", id })}>{children}</a>
      <span class="tref-card" role="tooltip">
        <b>#{t.id}</b> {t.anchor.path ?? t.path}{t.region ? ` · ${whereText(t)}` : `:${rangeText(t.anchor.range ?? t.range)}`} <ThreadBadges t={t} />
        <span class="tref-title">{t.title}</span>
        {t.last && t.commentCount > 1 ? (
          <span class="tref-last">
            ↳ <b>{t.last.name}</b>: {t.last.preview}
          </span>
        ) : null}
      </span>
    </span>
  );
}

/** A link for a file a message names, where the page has them: a thread's messages. */
export type FileLink = (r: FileRef, label?: ComponentChildren) => ComponentChildren;

/** Thread refs (`#12`) and file refs as links. */
function withRefs(text: string, fileLink: FileLink | undefined, threads = true): ComponentChildren {
  const found: { index: number; length: number; node: ComponentChildren }[] = fileLink ? fileRefs(text).map((r) => ({ index: r.index, length: r.text.length, node: fileLink(r) })) : [];
  const taken = (at: number, n: number) => found.some((f) => at < f.index + f.length && at + n > f.index);
  if (threads) {
    for (const m of text.matchAll(THREAD_REF)) {
      if (!taken(m.index!, m[0].length)) found.push({ index: m.index!, length: m[0].length, node: <ThreadRef id={Number(m[1] ?? m[2])}>{m[0]}</ThreadRef> });
    }
  }
  found.sort((a, b) => a.index - b.index);
  const out: ComponentChildren[] = [];
  let pos = 0;
  for (const f of found) {
    out.push(text.slice(pos, f.index), f.node);
    pos = f.index + f.length;
  }
  out.push(text.slice(pos));
  return out;
}

// Messages keep their plain formatting; only explicit links and inline code use Markdown syntax.
const messageMarkdown = new MarkdownIt("zero", { html: false }).enable(["link", "backticks"]);
const validateMessageLink = messageMarkdown.validateLink.bind(messageMarkdown);
messageMarkdown.validateLink = (href) => !/^(?:data|file):/i.test(href) && validateMessageLink(href);

function messageInline(text: string, fileLink: FileLink | undefined): ComponentChildren {
  const tokens = messageMarkdown.parseInline(text, {})[0]?.children ?? [];
  const out: ComponentChildren[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (t.type === "link_open") {
      const inner = [];
      while (tokens[i + 1] && tokens[i + 1]!.type !== "link_close") inner.push(tokens[++i]!);
      i++;
      const href = String(t.attrGet("href") ?? "");
      const text = inner.map((t) => t.content).join("");
      const label = inner.map((t) => t.type === "code_inline" ? <code>{t.content}</code> : t.content);
      let destination = href;
      try { destination = decodeURIComponent(href); } catch { /* Invalid escapes remain literal. */ }
      const refs = fileRefs(destination);
      const ref = refs.length === 1 && refs[0]!.text === destination ? refs[0]! : null;
      const written = fileRefs(text);
      // A repeated destination is a generated path label; a descriptive label belongs to its author.
      const rawLabel = ref && written.length === 1 && written[0]!.text === text && written[0]!.path === ref.path && (written[0]!.start === null || (written[0]!.start === ref.start && written[0]!.end === ref.end && written[0]!.column === ref.column));
      if (ref && fileLink) out.push(fileLink(ref, rawLabel ? undefined : label));
      else out.push(<a href={href} title={t.attrGet("title") === null ? undefined : String(t.attrGet("title"))}>{label}</a>);
    } else if (t.type === "code_inline") out.push(<code>{withRefs(t.content, fileLink, false)}</code>);
    else out.push(withRefs(t.type === "softbreak" ? "\n" : t.content, fileLink));
  }
  return out;
}

function messageBlocks(text: string, fileLink: FileLink | undefined): ComponentChildren {
  return text.split(/```/).map((block, i) => i % 2 === 1
    ? <pre class="body-code">{withRefs(block.replace(/^\w*\n/, ""), fileLink, false)}</pre>
    : <span>{messageInline(block, fileLink)}</span>);
}

export function Body({ text, fileLink }: { text: string; fileLink?: FileLink }) {
  const blocks: ComponentChildren[] = [];
  let start = 0;
  for (const fence of diagramFences(text)) {
    if (!fence.closed) continue;
    blocks.push(messageBlocks(text.slice(start, fence.start), fileLink));
    blocks.push(<MessageDiagram key={fence.start} source={fence.source}>
      <pre class="body-code">{withRefs(fence.source, fileLink, false)}</pre>
    </MessageDiagram>);
    start = fence.end;
  }
  blocks.push(messageBlocks(text.slice(start), fileLink));
  return <div class="body">{blocks}</div>;
}

export function Kbd({ children }: { children: ComponentChildren }) {
  return <kbd>{children}</kbd>;
}

/** Scrolls a horizontal list so the items `first` … `last` are in view; when they do not fit, `last` wins. */
export function revealRange(list: HTMLElement | null, first: string, last: string): void {
  const a = list?.querySelector(first)?.getBoundingClientRect();
  const b = list?.querySelector(last)?.getBoundingClientRect() ?? a;
  if (!list || !a || !b) return;
  const box = list.getBoundingClientRect();
  const left = Math.min(a.left, b.left) - box.left + list.scrollLeft;
  const right = Math.max(a.right, b.right) - box.left + list.scrollLeft;
  const view = list.clientWidth;
  if (left >= list.scrollLeft && right <= list.scrollLeft + view) return;
  list.scrollLeft = right - left <= view ? left - (view - (right - left)) / 2 : right - view + 8;
}

export function roundTitle(r: Round): string {
  return r.index === 0 ? "before your first review" : `after your review ${r.index} · ${r.verdict === "approved" ? "approved" : "changes requested"} · ${ago(r.at!)}`;
}
