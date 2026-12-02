import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Demo, withBrowser } from "./lib.ts";

export async function versionGuide() {
  const demo = new Demo();
  try {
    demo.write("src/PriceCache.ts", "export const ttl = 60;\n");
    demo.write("src/Checkout.ts", "export const checkout = () => 'pay';\n");
    demo.commitBase();
    demo.write("src/PriceCache.ts", "export const ttl = 600;\nexport const clock = () => performance.now();\n");
    demo.write("src/Checkout.ts", "export const checkout = () => 'confirm and pay';\n");
    demo.write("docs/pricing.md", "# Pricing\n\nPrices expire after ten minutes.\n");
    demo.write("release-notes.txt", "Cache expiry is configurable.\n");
    writeFileSync(join(demo.repo, "..", "walkthrough.md"), "# Review the price cache\n\n1. Check the lifetime and the monotonic clock.\n   src/PriceCache.ts:1-2\n2. Check the explanation for readers.\n   docs/pricing.md:3\n");
    demo.stet("version", "create", "--label", "price cache and checkout", "--guide", join(demo.repo, "..", "walkthrough.md"));
    assert.match(demo.run(["bun", join(import.meta.dir, "../../src/cli.ts"), "guide", "1"]), /Review the price cache/);
    await withBrowser(demo, async (p) => {
      await p.go("#/compare/base..1");
      await p.waitFor(`document.querySelector('.guide-tabs .guide-tab')`);
      await p.keys(" ", "u", "g");
      await p.waitFor(`document.querySelectorAll('.guide-step').length === 2 && document.querySelector('.guide diffs-container')?.shadowRoot?.querySelector('[data-column-number]')`, 15000);
      await p.check(`document.querySelector('.guide-title')?.textContent === 'Review the price cache' && document.querySelector('.guide-rest')?.textContent.includes('src/Checkout.ts')`, "Guide shows its title, two steps and files not covered by the guide");
      const tabs = await p.need(".guide-tabs");
      const first = await p.need(".guide-step");
      const rest = await p.need(".guide-rest");
      await p.shot("agent-guide-1.png", [
        { html: "① <b>Guide</b> (<b>Space u g</b>): the agent’s explanation of this version, in steps, each with its actual lines", at: { x: 1120, y: 220 }, ring: tabs, to: { x: tabs.x + tabs.w / 2, y: tabs.y + tabs.h + 8 }, w: 420 },
        { html: "Read a step, then its small diff. The lines take comments just like the main Diff", at: { x: 1120, y: 820 }, ring: first, to: { x: first.x + 500, y: first.y + first.h + 8 }, w: 420 },
        { html: "<b>Not in the guide</b> lists changed files no step names. Check them too", at: { x: 1120, y: 930 }, ring: rest, to: { x: rest.x + 700, y: rest.y + rest.h + 8 }, w: 420 },
      ]);
      const number = await p.eval(`(() => { const el = document.querySelector('.guide diffs-container').shadowRoot.querySelector('code[data-additions] [data-column-number="2"]'); const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
      await p.click(number);
      await p.keys("i");
      await p.waitFor(`document.querySelector('.guide .new-thread textarea')`);
      await p.waitFor(`document.activeElement === document.querySelector('.guide .new-thread textarea')`);
      await p.eval(`(() => { const t = document.querySelector('.guide .new-thread textarea'); t.value = 'Should the lifetime come from a setting?'; t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
      await p.click(await p.need(".guide .new-thread button.primary"));
      await p.waitFor(`document.querySelector('.guide .thread-mini')?.textContent.includes('lifetime')`);
      await p.check(`document.querySelector('header.top')?.textContent.includes('1 draft') || !!document.querySelector('.draft-bar')`, "a comment on guide lines is saved as a review draft");
      await p.eval(`document.activeElement?.blur(); true`);
      await p.click(await p.need(".guide .guide-step a.guide-open"));
      await p.waitFor(`!document.querySelector('.guide') && location.hash.includes('file=src%2FPriceCache.ts') && location.hash.includes('line=1-2')`);
      await p.waitFor(`[...document.querySelectorAll('.codeview-host diffs-container')].some(c => c.shadowRoot?.querySelector('[data-stet-mark~="linked"]'))`);
      const marked = await p.eval(`(() => { const c = [...document.querySelectorAll('.codeview-host diffs-container')].find(c => c.shadowRoot.querySelector('[data-title]')?.textContent === 'src/PriceCache.ts'); const rows = [...c.shadowRoot.querySelectorAll('code[data-additions] [data-content] > [data-stet-mark~="linked"]')]; const a = rows[0].getBoundingClientRect(), b = rows.at(-1).getBoundingClientRect(); return { x: a.left, y: a.top, w: a.width, h: b.bottom - a.top }; })()`);
      await p.shot("agent-guide-2.png", [
        { html: "② <b>open in Diff</b> takes the step’s exact file and lines into the full comparison, highlighted. The saved draft follows the code", at: { x: 1050, y: 880 }, ring: marked, to: { x: marked.x + marked.w / 2, y: marked.y + marked.h + 8 }, w: 440 },
      ]);
      await p.go("#/drafts");
      await p.waitFor(`document.querySelector('.draft')?.textContent.includes('Should the lifetime')`);
      await p.check(`document.querySelector('.draft-head a')?.textContent.includes('src/PriceCache.ts:2')`, "the Guide comment keeps the real file and line on Drafts");
    });
  } finally { demo.dispose(); }
}
