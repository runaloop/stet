import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Demo, withBrowser } from "./lib.ts";

const path = "src/PriceCache.ts";
const code = (clock: string) => `export class PriceCache {
  private entries = new Map<string, { price: number; at: number }>();

  read(sku: string) {
    const now = ${clock};
    const hit = this.entries.get(sku);
    if (hit && now - hit.at < 600_000) return hit.price;
    return undefined;
  }
}
`;
export async function provenanceGuide() {
  const demo = new Demo();
  try {
    demo.write(path, "export class PriceCache {}\n");
    demo.commitBase();
    demo.write(path, code("Date.now()"));
    demo.stet("version", "create", "--label", "price cache");
    const id = demo.stet("comment", "add", "--file", path, "--range", "5-5", "--at", "1", "--body", "Use the monotonic clock", "--as", "reviewer", "--draft").id;
    demo.stet("review", "submit", "--as", "reviewer");
    demo.write(path, code("performance.now()"));
    demo.stet("reply", String(id), "--intent", "fixed", "--body", "src/PriceCache.ts:5 uses performance.now(), which does not move with the wall clock.");
    demo.stet("version", "create", "--label", "monotonic expiry");
    await withBrowser(demo, async (p) => {
      await p.go(`#/compare/1..2?file=${encodeURIComponent(path)}&line=5`);
      await p.waitFor(`document.querySelector('.codeview-host diffs-container')?.shadowRoot?.querySelector('[data-stet-mark~="cursor"]')`, 15000);
      await p.keys(" ", "g", "b");
      await p.waitFor(`document.querySelector('.blame-pop .blame-thread')`);
      await p.check(`document.querySelector('.blame-pop')?.textContent.includes('v2') && document.querySelector('.blame-pop')?.textContent.includes('round 1') && document.querySelector('.blame-pop .blame-thread')?.getAttribute('href') === '#/thread/${id}'`, "blame identifies version, round and the fixed thread");
      const pop = await p.need(".blame-pop");
      await p.shot("blame-1.png", [
        { html: "① Put the cursor on the changed line and press <b>Space g b</b>: which version brought this code, which round it answers, and the related thread", at: { x: 1050, y: 500 }, ring: pop, to: { x: pop.x + pop.w + 8, y: pop.y + pop.h / 2 }, w: 440 },
        { html: "The version opens its change at these lines; the thread opens the discussion. <b>Esc</b> closes this box", at: { x: 1050, y: 650 }, w: 430 },
      ]);
      await p.click(await p.need(".blame-pop .blame-thread"));
      await p.waitFor(`document.querySelector('.detail-head .tid')?.textContent === '#${id}'`);
      await p.click(await p.need(".code-tabs .seg button", "Then"));
      await p.waitFor(`document.querySelector('.code-label .restore-lines')`);
      const restore = await p.need(".code-label .restore-lines");
      await p.shot("restore-1.png", [
        { html: "① <b>Then</b> shows the commented code as it was in v1. <b>Restore as in v1</b> asks the agent to put back the exact original lines", at: { x: 470, y: 740 }, ring: restore, to: { x: restore.x + restore.w / 2, y: restore.y + restore.h + 8 }, w: 430 },
      ]);
      const before = readFileSync(join(demo.repo, path), "utf8");
      await p.click(restore);
      await p.waitFor(`document.querySelector('.comment.is-draft .restore')`);
      await p.go("#/drafts");
      await p.waitFor(`document.querySelector('.draft .restore-code')?.textContent.includes('Date.now()')`);
      const block = await p.need(".draft .restore");
      await p.shot("restore-2.png", [
        { html: "② The exact old text is saved with the draft. Review or discard it here, then submit when ready. Stet has not edited the working tree", at: { x: 1050, y: 520 }, ring: block, to: { x: 850, y: block.y + block.h + 8 }, w: 430 },
      ]);
      assert.equal(readFileSync(join(demo.repo, path), "utf8"), before);
      assert.equal(demo.stet("thread", "show", String(id)).comments.some((c: any) => c.restore), false);
      await p.check(`document.querySelector('.draft .restore-label')?.textContent === 'Restore as in v1 · line 5'`, "restore keeps the old version and line explicit in a private draft");
    });
  } finally { demo.dispose(); }
}
