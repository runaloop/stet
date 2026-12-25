import { Demo, withBrowser } from "./lib.ts";

export async function messageLinksGuide() {
  const demo = new Demo();
  try {
    demo.write("src/PriceCache.ts", "export const ttl = 60;\n");
    demo.write("src/Clock.ts", "export const now = () => Date.now();\n");
    demo.commitBase();
    demo.write("src/PriceCache.ts", "export const ttl = 600;\n");
    demo.stet("version", "create", "--label", "ten-minute price cache");
    const id = demo.stet("comment", "add", "--file", "src/PriceCache.ts", "--range", "1-1", "--at", "1", "--body", "Which clock does expiry use?", "--as", "reviewer").id;
    demo.stet("reply", String(id), "--intent", "answered", "--body", "The clock is in src/Clock.ts:1. It currently reads the wall clock; I can change it to monotonic time.");
    demo.write("src/Clock.ts", "export const now = () => performance.now();\n");
    demo.stet("version", "create", "--label", "monotonic clock");
    await withBrowser(demo, async (p) => {
      await p.go(`#/thread/${id}`);
      await p.waitFor(`document.querySelector('.thread-msgs .file-ref, .thread-msgs .file-link, .thread-msgs a[data-file]') || [...document.querySelectorAll('.thread-msgs .body a')].some(a => a.textContent.includes('Clock.ts:1'))`);
      const link = await p.need(".thread-msgs .body a", "Clock.ts:1");
      const msg = await p.need(".thread-msgs .comment.role-agent .comment-head");
      await p.shot("message-links-1.png", [
        { html: "① A compact filename:line link opens beside the conversation, at the code of that message. Focus or hover for the full path", at: { x: 470, y: 550 }, ring: link, to: { x: link.x - 8, y: link.y + link.h / 2 }, w: 420 },
        { html: "<b>Copy link</b> and the timestamp point to this particular message, unfolded and highlighted", at: { x: 470, y: 720 }, ring: msg, to: { x: msg.x - 8, y: msg.y + msg.h / 2 }, w: 420 },
      ]);
      await p.click(link);
      await p.pointer([{ type: "pointerMove", x: 1000, y: 900 }]);
      await p.waitFor(`document.querySelector('.thread-code .peek diffs-container')?.shadowRoot?.textContent.includes('Date.now()')`);
      await p.check(`document.querySelector('.peek-head')?.textContent.includes('v1') && !!document.querySelector('.thread-msgs textarea') && !document.querySelector('.peek diffs-container')?.shadowRoot?.textContent.includes('performance.now()')`, "file link opens the message snapshot and keeps the conversation visible");
      const head = await p.need(".peek-head");
      const latest = await p.need(".peek-latest");
      await p.shot("message-links-2.png", [
        { html: "② This is <b>v1</b>, when the reply was written. <b>in v2</b> follows the same lines in the newest code; the conversation stays here", at: { x: 470, y: 550 }, ring: head, to: { x: latest.x + latest.w / 2, y: latest.y + latest.h + 8 }, w: 430 },
        { html: "Browser <b>Back</b> or <b>Esc</b> closes the preview; <b>Forward</b> brings it back", at: { x: 470, y: 720 }, w: 420 },
      ]);
      await p.b.traverse(-1);
      await p.waitFor(`!document.querySelector('.thread-code .peek')`);
      await p.b.traverse(1);
      await p.waitFor(`document.querySelector('.thread-code .peek diffs-container')?.shadowRoot?.textContent.includes('Date.now()')`);
      await p.click(await p.need(".peek-latest"));
      await p.waitFor(`document.querySelector('.thread-code .peek diffs-container')?.shadowRoot?.textContent.includes('performance.now()')`);
      await p.eval(`document.querySelector('.thread-msgs .comment.role-agent a.when').click(); true`);
      await p.waitFor(`document.querySelector('.msg.linked')`);
      await p.check(`location.hash.includes('comment=') && document.querySelector('.msg.linked')?.textContent.includes('The clock is in') && !document.querySelector('.msg.linked')?.classList.contains('folded')`, "message timestamp navigates to that reply, unfolded and highlighted; preview Back/Forward and latest work");
    });
  } finally { demo.dispose(); }
}
