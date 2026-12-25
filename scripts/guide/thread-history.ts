import { Demo, withBrowser } from "./lib.ts";

/** Replacement, deletion and unknown placement are separate from the discussion's state. */
export async function threadHistoryGuide() {
  const demo = new Demo();
  let checked = 0;
  const check = (ok: boolean, label: string) => { if (!ok) throw new Error(label); checked++; console.log(`ok ${label}`); };
  const source = (field: string, tail = "") => `export class RetryQueue {\n  constructor() {}\n  options = {\n    ${field},\n    enabled: true,\n  };\n}\n${tail}`;
  const options = (mode: "original" | "removed" | "partial") => ["export class QueueOptions {", "  configure() {",
    ...Array.from({ length: 10 }, (_, i) => `    const ${mode === "removed" ? "replacement" : mode === "partial" && i === 6 ? "retryLimit" : "option"}${i + 1} = ${i + 1};`),
    "    return true;", "  }", "}", ""].join("\n");
  const rewrite = Array.from({ length: 30 }, (_, i) => `export const entry${i + 1} = ${i + 1};`);
  try {
    demo.write("src/RetryQueue.ts", source("oldLimit: 1"));
    demo.write("src/LegacyQueue.ts", "export class LegacyQueue {\n  retry() { return 1; }\n}\n");
    demo.write("src/ActiveQueue.ts", "export class ActiveQueue {\n  retry() { return 3; }\n}\n");
    demo.write("src/Entries.ts", rewrite.join("\n") + "\n");
    demo.write("src/QueueOptions.ts", options("original"));
    demo.commitBase();
    demo.stet("version", "create", "--label", "Initial queue configuration");
    const thread = (file: string, range: string, body: string) => demo.stet("comment", "add", "--file", file, "--range", range, "--at", "1", "--body", body, "--as", "reviewer").id as number;
    const replaced = thread("src/RetryQueue.ts", "4", "Does this option belong in the queue configuration?");
    const deleted = thread("src/LegacyQueue.ts", "2", "Can this legacy path be removed?");
    const unlocated = thread("src/Entries.ts", "10-12", "Explain these entries before rewriting them.");
    const partial = thread("src/QueueOptions.ts", "3-12", "Explain these ten options before changing their defaults.");
    demo.write("src/RetryQueue.ts", source("oldLimit: 1", "export const active = true;\n"));
    demo.stet("version", "create", "--label", "An unrelated follow-up");
    demo.write("src/RetryQueue.ts", source("retryLimit: 3", "export const active = true;\n"));
    demo.remove("src/LegacyQueue.ts");
    const next = [...rewrite];
    next.splice(2, 20, ...Array.from({ length: 20 }, (_, i) => `export const replacement${i + 1} = 'new';`));
    demo.write("src/Entries.ts", next.join("\n") + "\n");
    demo.write("src/QueueOptions.ts", options("removed"));
    demo.stet("version", "create", "--label", "Replace the option and retire the legacy queue");
    demo.write("src/QueueOptions.ts", options("partial"));
    demo.stet("version", "create", "--allow-empty", "--label", "A later version preserves history");
    for (let i = 0; i < 6; i++) demo.stet("reply", String(partial), "--body", `Follow-up ${i + 1}.\n\n` + Array.from({ length: 6 }, (_, j) => `Option ${j + 1} still needs a documented default and a clear name.\n`).join("\n"));
    await withBrowser(demo, async (p) => {
      await p.b.send("browsingContext.activate", { context: p.b.context });
      const open = async (id: number) => {
        await p.go(`#/thread/${id}`);
        await p.waitFor(`document.querySelector('.detail-head .tid')?.textContent === '#${id}'`);
        await p.waitFor(`document.querySelector('.code-area diffs-container')?.shadowRoot?.querySelector('[data-line]')`);
      };
      const notice = () => p.eval(`document.querySelector('.thread-code-notice')?.textContent`);
      await open(replaced);
      await p.waitFor(`document.querySelector('[data-code-state="replaced"]')`);
      await p.waitFor(`document.querySelector('[data-code-action="removal"]')?.textContent.includes('v2 → v3')`);
      check((await notice()).includes("no longer present in v4"), "the notice explicitly says the commented code is absent from the selected revision");
      check(await p.eval(`document.querySelector('.thread-msgs').firstElementChild.matches('.thread-code-notice') && !document.querySelector('.code-area .thread-code-notice')`), "the explanation is above the conversation, beside the original comment");
      check(await p.eval(`document.querySelector('[data-side="old"]').textContent.includes('v1') && document.querySelector('[data-side="new"]').textContent.includes('v4')`), "replacement labels the original and selected versions");
      const marker = await p.eval(`(() => { const host = document.querySelector('.code-area diffs-container'); const m = host.querySelector('.thread-marker') ?? host.shadowRoot.querySelector('.thread-marker'); if (!m) return null; const r = m.getBoundingClientRect(); const h = host.getBoundingClientRect(); return { left: r.left, mid: h.left + h.width / 2, text: m.textContent }; })()`);
      check(marker && marker.left < marker.mid && marker.text.includes('historical location'), "the replacement's thread marker is on the old side, with its historical version");
      const versions = await p.need(".thread-version-headings");
      const banner = await p.need(".thread-code-notice");
      await p.shot("thread-history-replaced.png", [
        { html: "① The code status stays above the discussion. Open the current code or the exact removal: v2 → v3", at: { x: 680, y: 100 }, ring: banner, w: 460 },
        { html: "② Both sides name their version: original commented code and selected version", at: { x: 600, y: 400 }, ring: versions, w: 390 },
      ]);
      await p.click(await p.need('[data-code-action="current"]'));
      await p.waitFor(`document.querySelector('.code-tabs .on')?.textContent === 'At v4'`);
      await p.waitFor(`document.querySelector('.code-area diffs-container')?.shadowRoot?.textContent.includes('retryLimit')`);
      check(await p.eval(`!document.querySelector('.code-area .thread-marker')`), "the single-version replacement does not acquire the original thread marker");
      check(true, "current-code navigation actually shows the replacement source");
      await p.click(await p.need('[data-code-action="removal"]'));
      await p.waitFor(`document.querySelector('[data-side="old"]')?.textContent.includes('v2') && document.querySelector('[data-side="new"]')?.textContent.includes('v3')`);
      check(true, "removal navigation compares the last surviving version with the first replacement");
      await p.click(await p.need('.code-tabs button', 'Then'));
      check((await notice()).includes("no longer present in v3"), "the removal notice remains visible when viewing the original code");
      await p.click(await p.need('[data-code-action="removal"]'));
      await p.waitFor(`document.querySelector('[data-side="old"]')`);
      await p.click(await p.need(".code-tabs button", "unified"));
      await p.waitFor(`document.querySelector('.code-tabs > button:last-child')?.textContent === 'split'`);
      check((await notice()).includes("replaced"), "unified diff keeps the explicit replacement notice and version labels");
      await p.click(await p.need(".code-tabs button", "split"));
      await p.click(await p.need('.timeline .step button', 'v2'));
      await p.waitFor(`document.querySelector('.timeline .selected .step-label')?.textContent === 'v2' && !document.querySelector('.thread-code-notice')`);
      check(true, "a revision that still contains the commented code has no removal notice");

      await open(deleted);
      await p.waitFor(`document.querySelector('.historical-code.deleted')`);
      check((await notice()).includes("This file is no longer present in v4") && (await notice()).includes("v2 → v3") && (await notice()).includes("still open"), "later versions preserve the confirmed deletion transition without resolving the discussion");
      check(await p.eval(`document.querySelector('.thread-code-absent').textContent.includes('v4') && !document.querySelector('.historical-code [data-side="new"]')`), "the selected version is empty and old source has a separate historical frame");
      await p.waitFor(`!!document.querySelector('.historical-code diffs-container')?.shadowRoot?.querySelector('[data-stet-mark~="history-removed"]')`);
      check(true, "the deleted fragment is marked in red with a minus on its historical lines");
      await p.shot("thread-history-deleted.png", [{ html: "③ This file is absent at v4. The source below is explicitly historical; the discussion stays open", at: { x: 1350, y: 250 }, ring: await p.need(".thread-code-absent"), w: 390 }]);
      await p.click(await p.need(".code-tabs button", "At v4"));
      await p.waitFor(`document.querySelector('[data-current-code="absent"]')`);
      check(await p.eval(`!document.querySelector('.historical-code') && !document.querySelector('.code-area diffs-container')`), "the current version of a deleted file never substitutes red historical source");
      await p.waitFor(`document.querySelector('.thread-current-files')?.textContent.includes('ActiveQueue.ts')`);
      check(await p.eval(`!document.querySelector('.thread-current-files').textContent.includes('LegacyQueue.ts')`), "the current folder lists only files that still exist");
      await p.click(await p.need('.thread-current-files button', 'ActiveQueue.ts'));
      await p.waitFor(`document.querySelector('.peek diffs-container')?.shadowRoot?.textContent.includes('return 3')`);
      check(await p.eval(`document.querySelector('.peek-head .path').textContent === 'src/ActiveQueue.ts' && !document.querySelector('.peek-head .badge') && !document.querySelector('.peek diffs-container').shadowRoot.querySelector('[data-stet-mark~="history-removed"]')`), "a current sibling opens its real current source without a deletion mark");
      await p.click(await p.need('[data-code-action="current"]'));
      await p.waitFor(`!document.querySelector('.peek')`);
      check(true, "View current code dismisses an existing file preview before showing the current state");
      await p.click(await p.need(".code-tabs button", "Then"));
      await p.waitFor(`document.querySelector('.historical-code h4')?.textContent.includes('v1')`);
      check((await notice()).includes("no longer present in v4"), "Then retains the deletion notice above the original historical code");
      await p.click(await p.need(".code-tabs button", "Diff"));
      await p.click(await p.need('[data-code-action="removal"]'));
      await p.waitFor(`document.querySelector('.thread-code-absent').textContent.includes('v3') && document.querySelector('.historical-code h4').textContent.includes('v2')`);
      check(true, "file-deletion navigation opens the removal version with the immediately preceding source");
      await p.click(await p.need('[data-code-action="current"]'));
      await p.waitFor(`document.querySelector('.thread-code-absent').textContent.includes('v4')`);
      check(true, "current-code navigation shows an explicit empty state when the file is deleted");

      await open(unlocated);
      await p.waitFor(`document.querySelector('.historical-code.unlocated')`);
      check((await notice()).includes("Cannot locate") && (await notice()).includes("Deletion is not confirmed"), "an unlocated anchor never claims that its code was deleted");
      check(await p.eval(`!document.querySelector('[data-code-action="removal"]')`), "an unknown removal boundary has no misleading removal link");
      await p.waitFor(`!!document.querySelector('.historical-code diffs-container')?.shadowRoot?.querySelector('[data-line]')`);
      check(await p.eval(`!document.querySelector('.historical-code diffs-container').shadowRoot.querySelector('[data-stet-mark~="history-removed"]')`), "unknown placement does not paint historical source as confirmed deletion");
      await p.shot("thread-history-unlocated.png", [{ html: "④ A lost location is not proof of deletion. The earlier source remains available without a deletion claim", at: { x: 680, y: 100 }, ring: await p.need(".thread-code-notice"), w: 460 }]);
      await p.click(await p.need('[data-code-action="current"]'));
      await p.waitFor(`document.querySelector('[data-current-code="file"] diffs-container')?.shadowRoot?.textContent.includes('replacement1')`);
      check(await p.eval(`!document.querySelector('.historical-code') && !document.querySelector('[data-current-code="file"] diffs-container').shadowRoot.querySelector('[data-stet-mark~="history-removed"]')`), "when only the thread location is lost, current code shows the real current file instead of earlier lines");

      await open(partial);
      await p.waitFor(`document.querySelector('[data-code-state="partial"]')?.textContent.includes('1 of 10 original lines changed or removed; 9 remain unchanged')`);
      check(await p.eval(`!document.querySelector('[data-code-state="replaced"]') && !document.querySelector('[data-code-action="removal"]')`), "nine restored lines and one remaining edit are partial changes, with no whole-fragment deletion claim");
      await p.click(await p.need('[data-code-action="compare"]'));
      await p.waitFor(`document.querySelector('[data-side="old"]')?.textContent.includes('v1')`);
      check(true, "the partial-change card compares with the originally commented version");
      await p.eval(`document.querySelector('.thread-msgs').scrollTop = 0; true`);
      await p.shot("thread-history-partial.png", [{ html: "⑤ Nine original lines are back; one remains changed. The discussion stays open and its code status follows the conversation", at: { x: 680, y: 100 }, ring: await p.need(".thread-code-notice"), w: 460 }]);
      const stuck = await p.eval(`(() => { const pane = document.querySelector('.thread-msgs'); const card = pane.querySelector('.thread-code-notice'); pane.scrollTop = 600; const a = pane.getBoundingClientRect(); const b = card.getBoundingClientRect(); return { scroll: pane.scrollTop, gap: Math.abs(a.top - b.top) }; })()`);
      check(stuck.scroll > 100 && stuck.gap <= 2, "the code-status card stays at the top of the conversation when replies scroll");
      const comment = demo.stet("thread", "show", String(partial)).comments[2].id;
      await p.go(`#/thread/${partial}?comment=${comment}`);
      await p.waitFor(`document.querySelector('.msg.at-cursor[data-id="${comment}"]')`);
      await p.sleep(300);
      const target = await p.eval(`(() => { const card = document.querySelector('.thread-code-notice').getBoundingClientRect(); const head = document.querySelector('.msgs-head').getBoundingClientRect(); const msg = document.querySelector('.msg[data-id="${comment}"]').getBoundingClientRect(); return { msgTop: msg.top, cardBottom: card.bottom, headBottom: head.bottom }; })()`);
      check(target.msgTop >= target.cardBottom && target.msgTop >= target.headBottom - 2, "opening a message link places its header below the sticky status card");
      await p.keys("}");
      await p.sleep(100);
      check(await p.eval(`(() => { const msg = document.querySelector('.msg.at-cursor'); const head = document.querySelector('.msgs-head').getBoundingClientRect(); return msg?.dataset.id !== '${comment}' && msg.getBoundingClientRect().top >= head.bottom - 2; })()`), "keyboard navigation keeps the next message below the sticky conversation headings");
      await p.b.viewport(900, 800);
      await p.waitFor(`getComputedStyle(document.querySelector('.thread-msgs')).overflowY !== 'auto'`);
      check(await p.eval(`getComputedStyle(document.querySelector('.thread-code-notice')).position === 'sticky' && document.querySelector('.thread-code-notice').getBoundingClientRect().right <= innerWidth`), "the same card fits a narrow page without overlapping the code column");
      const geometry = async (withNotice = true) => {
        await p.eval(`document.querySelector('.thread-msgs').scrollTop = 0; document.querySelector('.pane').scrollTop = 0; true`);
        await p.sleep(100);
        const base = await p.eval(`(() => { const c = document.querySelector('.thread-msgs'); const scroller = getComputedStyle(c).overflowY === 'auto' ? c : document.querySelector('.pane'); const first = c.querySelector('${withNotice ? '.thread-code-notice' : '.msgs-head'}'); return first.getBoundingClientRect().top - scroller.getBoundingClientRect().top; })()`);
        const readings = [];
        for (const offset of [0, 20, 60, 160, 450, 250, 60, 0]) {
          await p.eval(`(() => { const c = document.querySelector('.thread-msgs'); const scroller = getComputedStyle(c).overflowY === 'auto' ? c : document.querySelector('.pane'); scroller.scrollTop = ${base + offset}; return true; })()`);
          await p.sleep(80);
          const reading = await p.eval(`(() => { const c = document.querySelector('.thread-msgs'); const scroller = getComputedStyle(c).overflowY === 'auto' ? c : document.querySelector('.pane'); const n = c.querySelector('.thread-code-notice')?.getBoundingClientRect(); const h = c.querySelector('.msgs-head').getBoundingClientRect(); const r = scroller.getBoundingClientRect(); return { gap: n ? h.top - n.bottom : h.top - r.top, noticeHeight: n?.height, visible: (!n || n.top >= r.top - 1) && h.bottom < r.bottom }; })()`);
          readings.push({ offset, ...reading });
        }
        check(readings.filter((r) => r.offset >= 60).every((r) => Math.abs(r.gap) <= 1 && r.visible), `sticky headings have no gap or overlap on down/up scroll (${withNotice ? 'warning' : 'no warning'})`);
        return readings;
      };
      await p.b.viewport(1920, 1080);
      await p.eval(`document.querySelectorAll('.unfold').forEach(b => b.click()); document.querySelector('.thread-msgs').dispatchEvent(new WheelEvent('wheel', { bubbles: true })); true`);
      const wide = await geometry();
      check(wide[0]!.gap >= 10, "the normal space and thread card remain before the messages stick");
      await p.eval(`document.querySelector('.thread-msgs').scrollTop = 450; true`);
      await p.sleep(100);
      const stickyCard = await p.need(".thread-code-notice");
      const stickyHead = await p.need(".msgs-head");
      await p.shot("thread-history-sticky.png", [{ html: "The code warning and message controls stay together while replies scroll; no message text shows through between them", at: { x: 470, y: 650 }, ring: { x: stickyHead.x, y: stickyCard.y + stickyCard.h - 3, w: stickyHead.w, h: stickyHead.h + 6 }, to: { x: stickyHead.x - 8, y: stickyHead.y + stickyHead.h / 2 }, w: 440 }]);
      await p.eval(`document.querySelector('.detail').style.setProperty('--msgs-w', '330px'); true`);
      await p.sleep(100);
      const wrapped = await geometry();
      check(wrapped[0]!.noticeHeight > wide[0]!.noticeHeight, "wrapping really increases the warning's height before testing its sticky offset");
      await p.click(await p.need('.msgs-head .link'));
      await p.sleep(150);
      check(await p.eval(`(() => { const line = document.querySelector('.thread-msgs .new-line').getBoundingClientRect(); const head = document.querySelector('.msgs-head').getBoundingClientRect(); const pane = document.querySelector('.thread-msgs').getBoundingClientRect(); return line.top >= head.bottom - 1 && line.top < pane.bottom; })()`), "the unread control reveals its marker below wrapped sticky headings");
      await p.click(await p.need('.msgs-splitter .splitter-swap'));
      await p.waitFor(`document.querySelector('.detail').classList.contains('msgs-left')`);
      await geometry();
      for (const width of [900, 390]) {
        await p.b.viewport(width, 800);
        await p.waitFor(`getComputedStyle(document.querySelector('.thread-msgs')).overflowY !== 'auto'`);
        await geometry();
      }
      await p.b.viewport(1920, 1080);
      await p.eval(`document.querySelector('.pane').scrollTop = 0; document.querySelector('.thread-code').scrollTop = 0; true`);
      await p.click(await p.need('.timeline .step button', 'v2'));
      await p.waitFor(`!document.querySelector('.thread-code-notice')`);
      await geometry(false);
      await p.b.viewport(900, 800);
      await p.sleep(100);
      await geometry(false);
      check([replaced, deleted, unlocated, partial].every((id) => demo.stet("thread", "show", String(id)).thread.status === "open"), "viewing replacement, deletion, partial restoration and historical source never resolves any thread");
    });
    console.log(`${checked} thread history browser checks passed`);
  } finally { demo.dispose(); }
}
