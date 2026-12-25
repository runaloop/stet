import assert from "node:assert/strict";
import { Demo, withBrowser } from "./lib.ts";

export async function reviewRoundGuide() {
  const demo = new Demo();
  const path = "src/PriceCache.ts";
  try {
    demo.write(path, "export const ttl = 60;\n");
    demo.commitBase();
    demo.write(path, "export const ttl = 600;\n");
    demo.stet("version", "create", "--label", "cache prices for ten minutes");
    const id = demo.stet("comment", "add", "--file", path, "--range", "1-1", "--at", "1", "--body", "Can the lifetime be a setting?", "--as", "reviewer").id;
    demo.stet("reply", String(id), "--intent", "question", "--body", "I can keep ten minutes as the default and accept a setting. Shall I do that?");
    await withBrowser(demo, async (p) => {
      await p.go(`#/thread/${id}`);
      await p.waitFor(`document.querySelector('.head-actions .resolve-msg')`);
      await p.click(await p.need(".head-actions .resolve-msg"));
      await p.waitFor(`document.querySelector('.resolve-box textarea')`);
      await p.waitFor(`document.activeElement === document.querySelector('.resolve-box textarea')`);
      await p.eval(`(() => { const t = document.querySelector('.resolve-box textarea'); t.value = 'Yes, keep ten minutes as the default and accept a setting.'; t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
      const box = await p.need(".resolve-box");
      const button = await p.need(".resolve-box button.primary");
      await p.shot("review-resolve.png", [
        { html: "① <b>Resolve with message</b>: your last instruction to the agent. It saves a draft; the discussion stays open until you submit", at: { x: 470, y: 450 }, ring: box, to: { x: button.x - 8, y: button.y + button.h / 2 }, w: 420 },
      ]);
      await p.click(button);
      await p.waitFor(`document.querySelector('.state-strip')?.textContent.includes('resolves this thread when you submit')`);
      assert.equal(demo.stet("thread", "show", String(id)).comments.some((c: any) => c.body.startsWith("Yes, keep")), false, "agent cannot see the draft");
      assert.equal(demo.stet("thread", "show", String(id)).thread.status, "open");
      await p.waitFor(`document.querySelector('.thread-row .row-top')?.textContent.includes('reply drafted')`);
      await p.waitFor(`document.querySelector('.draft-bar') && !document.querySelector('.view-fade')`);
      await p.sleep(350);
      const replyMark = await p.need(".thread-row .badge-warn", "reply drafted");
      await p.shot("reply-drafted.png", [
        { html: "Your reply is saved, not sent. <b>reply drafted</b> marks prepared work in the thread list; submit the review to send it", at: { x: 470, y: 550 }, ring: replyMark, to: { x: replyMark.x + replyMark.w + 8, y: replyMark.y + replyMark.h / 2 }, w: 430 },
      ]);
      await p.go("#/drafts");
      await p.waitFor(`document.querySelector('.draft .resolves')`);
      const draft = await p.need(".draft");
      const actions = await p.need(".submit-actions");
      const guide = await p.need(".guide-prefs");
      await p.shot("review-drafts.png", [
        { html: "② Your saved comments are private drafts. This one also resolves its thread <b>when sent</b>", at: { x: 1050, y: 450 }, ring: draft, to: { x: 850, y: draft.y + draft.h + 8 }, w: 390 },
        { html: "<b>Request changes</b> sends the review. <b>Approve</b> says the version is done; drafts can go as nits", at: { x: 1050, y: 620 }, ring: actions, to: { x: 850, y: actions.y + actions.h + 8 }, w: 390 },
        { html: "Ask for a guide to the next version here, even when repository guides are off", at: { x: 1050, y: 790 }, ring: guide, to: { x: 850, y: guide.y + guide.h + 8 }, w: 390 },
      ]);
      await p.click(await p.need(".ask-guide input"));
      await p.click(await p.need(".submit-actions .primary"));
      await p.waitFor(`document.querySelector('.drafts h2')?.textContent.includes('0 drafts')`);
      const sent = demo.stet("thread", "show", String(id));
      assert.equal(sent.thread.status, "resolved");
      assert.ok(sent.comments.some((c: any) => c.body.startsWith("Yes, keep") && !c.draft), JSON.stringify(sent.comments));
      assert.equal(demo.stet("status").guide, "requested");
      console.log("  ✓ draft invisible to agent; submit sends it, resolves thread and requests guide");
      demo.write(path, "export const ttl = Number(process.env.PRICE_TTL ?? 600);\n");
      demo.stet("reply", String(id), "--intent", "fixed", "--body", "The lifetime is configurable now; ten minutes remains the default.");
      demo.stet("version", "create", "--label", "configurable price cache");
      // Reload after the handover: the live banner can overcount if status arrives before its event.
      // That product issue is recorded separately; approval is shown on the settled snapshot.
      await p.b.send("browsingContext.reload", { context: p.b.context, wait: "complete" });
      await p.go("#/drafts");
      await p.go("#/drafts");
      await p.waitFor(`document.querySelector('.submit-actions .approve')?.textContent.includes('v2')`);
      await p.check(`!document.querySelector('.banner')?.textContent.includes('v3')`, "reloaded page shows the settled two-version review before approval");
      await p.click(await p.need(".submit-actions .approve"));
      await p.waitFor(`document.querySelector('header.top')?.textContent.includes('approved at v2')`);
      await p.go("#/overview");
      await p.waitFor(`document.querySelector('header.top')?.textContent.includes('approved at v2') && !document.querySelector('.view-fade')`);
      const verdict = await p.need("header.top .verdict");
      await p.shot("review-approved.png", [
        { html: "③ With no drafts left, <b>Approve v2</b> approves the version. It stays a review you can revisit; approval does not close it", at: { x: 1250, y: 550 }, ring: verdict, to: { x: verdict.x + verdict.w / 2, y: verdict.y + verdict.h + 8 }, w: 420 },
      ]);
      demo.write(path, "export const ttl = Number(process.env.PRICE_TTL ?? 300);\n");
      await p.keys("R");
      await p.waitFor(`document.querySelector('header.top')?.textContent.includes('changed after')`, 15000);
      await p.check(`document.querySelector('header.top')?.textContent.includes('approved at v2') && document.querySelector('header.top')?.textContent.includes('changed after')`, "new code keeps the approved version explicit and says changed after");
    });
  } finally { demo.dispose(); }
}
