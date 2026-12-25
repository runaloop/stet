import type { ThreadSummary } from "../core/types.ts";

/** Prepared replies are still private: turn ownership changes only when they are sent. */
export function replyDraftReady(t: ThreadSummary): boolean {
  return !t.draft && t.replyDraft?.state === "ready";
}

export function needsReviewerReply(t: ThreadSummary): boolean {
  return t.status === "open" && !t.draft && t.needsReply === "reviewer" && !replyDraftReady(t);
}

export function reviewerReplies(threads: readonly ThreadSummary[]) {
  const all = threads.filter((t) => t.status === "open" && !t.draft && t.needsReply === "reviewer");
  return { pending: all.filter(needsReviewerReply), prepared: all.filter(replyDraftReady) };
}

export function replyDraftLabel(t: ThreadSummary): string | null {
  return t.draft || !t.replyDraft ? null : t.replyDraft.state === "ready" ? "reply drafted" : "draft needs review";
}
