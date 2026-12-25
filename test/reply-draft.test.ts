import { afterAll, describe, expect, test } from "bun:test";
import { ensureReview, openContext, type Ctx } from "../src/core/context.ts";
import { addReply, addThread, createVersion, discardDraft, editDraft, listThreads, status, submitReview, threadDetail, threadSummaries } from "../src/core/service.ts";
import { reviewerReplies, replyDraftLabel } from "../src/ui/replies.ts";
import { threadStrip } from "../src/ui/strip.ts";
import { tags } from "../src/tui/views/thread.ts";
import { Fixture, lines } from "./helpers/fixture.ts";

const fixtures: Fixture[] = [];
const contexts: Ctx[] = [];
afterAll(() => { contexts.forEach((c) => c.store.close()); fixtures.forEach((f) => f.cleanup()); });

async function setup() {
  const f = new Fixture(); fixtures.push(f);
  f.write("src/Cache.ts", lines(5)); f.commit("base"); f.git(["checkout", "-q", "-b", "feature"]);
  f.write("src/Cache.ts", lines(6));
  const reviewer = await openContext({ cwd: f.root, role: "reviewer", author: "Reviewer" }); contexts.push(reviewer);
  const agent = { ...reviewer, role: "agent" as const, author: "Agent" };
  const review = await ensureReview(agent); await createVersion(agent, review, { label: "v1" });
  const t = await addThread(reviewer, review, { path: "src/Cache.ts", start: 2, end: 2, at: "1", body: "Can this be configurable?" });
  await addReply(agent, review, t.id, { body: "Yes, with a setting", intent: "answered" });
  const summary = async (ctx = reviewer) => (await threadSummaries(ctx, review, { ids: [t.id], withAnchor: false }))[0]!;
  return { f, reviewer, agent, review, id: t.id, summary };
}

describe("private reply draft state", () => {
  test("save, reopen, edit, discard and submit distinguish preparation without changing turn, unread or agent visibility", async () => {
    const { f, reviewer, agent, review, id, summary } = await setup();
    const before = await summary(); expect(before.needsReply).toBe("reviewer"); expect(before.unread).toBe(true);
    const agentBefore = await summary(agent);
    const draft = await addReply(reviewer, review, id, { body: "PRIVATE: please add a setting", draft: true });
    const saved = await summary();
    expect(saved).toMatchObject({ needsReply: "reviewer", status: "open", unread: true, replyDraft: { count: 1, state: "ready" } });
    expect(saved.last).toEqual(before.last);
    expect(await summary(agent)).toEqual(agentBefore);
    expect(JSON.stringify(await listThreads(agent, review, {}))).not.toContain("PRIVATE");
    expect((await status(agent, review)).counts).toMatchObject({ drafts: 0, needsAgent: 0, needsReviewer: 1 });
    expect((await threadDetail(agent, review, id)).comments.some((c) => c.id === draft.id)).toBe(false);
    const reopened = await openContext({ cwd: f.root, role: "reviewer", author: "Reviewer" }); contexts.push(reopened);
    expect(await summary(reopened)).toMatchObject({ replyDraft: { count: 1, state: "ready" } });
    editDraft(reviewer, review, draft.id, "PRIVATE: an updated setting instruction");
    expect(await summary()).toMatchObject({ replyDraft: { count: 1, state: "ready" } });
    discardDraft(reviewer, review, draft.id);
    expect((await summary()).replyDraft).toBeUndefined();
    const second = await addReply(reviewer, review, id, { body: "Use seconds", draft: true });
    submitReview(reviewer, review);
    expect(await summary()).toMatchObject({ needsReply: "agent", status: "open" });
    expect((await summary()).replyDraft).toBeUndefined();
    expect((await threadDetail(agent, review, id)).comments.find((c) => c.id === second.id)).toMatchObject({ body: "Use seconds", draft: false });
  });

  test("new published activity and versions make saved drafts outdated; resaving or discarding each old draft restores readiness", async () => {
    const { f, reviewer, agent, review, id, summary } = await setup();
    // An agent can publish a draft created before the reviewer's draft; ids and timestamps cannot order publication.
    await addReply(agent, review, id, { body: "A later clarification", draft: true });
    const first = await addReply(reviewer, review, id, { body: "Prepared instruction", draft: true });
    reviewer.store.db.run("UPDATE comments SET created_at = '2026-01-01T00:00:00.000Z'");
    submitReview(agent, review);
    expect(await summary()).toMatchObject({ needsReply: "reviewer", replyDraft: { count: 1, state: "outdated" } });
    const second = await addReply(reviewer, review, id, { body: "A fresh followup", draft: true });
    expect((await summary()).replyDraft).toEqual({ count: 2, state: "outdated" });
    editDraft(reviewer, review, first.id, "Updated after reading the clarification");
    expect((await summary()).replyDraft).toEqual({ count: 2, state: "ready" });
    f.write("src/Cache.ts", lines(7)); await createVersion(agent, review, { label: "v2" });
    expect((await summary()).replyDraft).toEqual({ count: 2, state: "outdated" });
    editDraft(reviewer, review, first.id, "Checked against v2");
    expect((await summary()).replyDraft?.state).toBe("outdated");
    discardDraft(reviewer, review, second.id);
    expect((await summary()).replyDraft).toEqual({ count: 1, state: "ready" });
    // Viewing a historical version changes the code view, not the saved work state.
    expect((await threadSummaries(reviewer, review, { ids: [id], against: "1" }))[0]!.replyDraft).toEqual({ count: 1, state: "ready" });
    // The reviewer now sends an older-id draft after the newer agent publication.
    submitReview(reviewer, review);
    const sent = await threadDetail(reviewer, review, id);
    expect(sent.thread).toMatchObject({ needsReply: "agent", last: { id: first.id, role: "reviewer" } });
    expect(sent.thread.replyDraft).toBeUndefined();
    expect(threadStrip(sent)).toMatchObject({ kind: "waiting" });
  });

  test("new thread drafts and the other role's private drafts never count as prepared replies", async () => {
    const { reviewer, agent, review, id, summary } = await setup();
    await addReply(agent, review, id, { body: "PRIVATE agent thought", draft: true });
    expect((await summary()).replyDraft).toBeUndefined();
    const root = await addThread(reviewer, review, { path: "src/Cache.ts", start: 1, end: 1, at: "1", body: "A draft thread", draft: true });
    await addReply(reviewer, review, root.id, { body: "Extra private thought", draft: true });
    const own = (await listThreads(reviewer, review, { drafts: true })).find((t) => t.id === root.id)!;
    expect(own.draft).toBe(true); expect(own.replyDraft).toBeUndefined();
    expect((await listThreads(agent, review, { drafts: true })).some((t) => t.id === root.id)).toBe(false);
  });

  test("shared list and round derivation separates ready, outdated and unsent new-thread drafts", async () => {
    const { reviewer, agent, review, id, summary } = await setup();
    const pending = await summary();
    await addReply(reviewer, review, id, { body: "Ready", draft: true });
    const ready = await summary();
    expect(reviewerReplies([ready])).toEqual({ pending: [], prepared: [ready] });
    expect(replyDraftLabel(ready)).toBe("reply drafted");
    expect(JSON.stringify(tags(ready))).toContain("reply drafted");
    expect(JSON.stringify(tags(ready))).not.toContain("your turn");
    await addReply(agent, review, id, { body: "New activity" });
    const old = await summary();
    expect(reviewerReplies([old])).toEqual({ pending: [old], prepared: [] });
    expect(replyDraftLabel(old)).toBe("draft needs review");
    expect(JSON.stringify(tags(old))).toContain("your turn");
    expect(reviewerReplies([pending, { ...ready, draft: true }])).toEqual({ pending: [pending], prepared: [] });
  });
});
