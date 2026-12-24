import { render } from "preact";
import { lineParts, rangeOver } from "../../web/usages.ts";

/**
 * The marks that say where `gd` goes, as CSS custom highlights named `stet-nav-<kind>`: the names of the cursor line
 * that can be followed (`line`, a dotted underline), the one name of that line when nothing else is marked (`single`,
 * a solid underline), and the one name the keys act on (`focus`, a tint and a solid underline: under the pointer, or
 * last clicked). Their ranges are kept here whatever the browser has, and copied into its highlights where it has them.
 */
export type Kind = "line" | "single" | "focus";

type Marked = Record<Kind, Range[]>;

const marked: Marked = { line: [], single: [], focus: [] };

const HIGHLIGHT = "stet-nav-";
const STYLE = "data-stet-nav";

/** The rules of the marks. They go into the document and into every code block's shadow root: a rule of the document does not reach into one. */
export const MARK_CSS = `
::highlight(${HIGHLIGHT}line) { text-decoration: underline dotted light-dark(rgb(47 111 221 / 0.75), rgb(110 162 255 / 0.8)); text-decoration-thickness: 1px; text-underline-offset: 3px; }
::highlight(${HIGHLIGHT}single) { text-decoration: underline solid light-dark(rgb(47 111 221 / 0.9), rgb(110 162 255 / 0.95)); text-decoration-thickness: 1px; text-underline-offset: 3px; }
::highlight(${HIGHLIGHT}focus) { background-color: light-dark(rgb(47 111 221 / 0.24), rgb(110 162 255 / 0.3)); text-decoration: underline solid light-dark(#2f6fdd, #6ea2ff); text-decoration-thickness: 2px; text-underline-offset: 3px; }
`;

const registry = (): HighlightRegistry | null => (typeof Highlight === "undefined" || typeof CSS === "undefined" ? null : CSS.highlights);

/** What a mark covers from now on: nothing, when the list is empty. */
export function setMark(kind: Kind, ranges: Range[]): void {
  marked[kind] = ranges;
  const all = registry();
  if (!all) return;
  let highlight = all.get(HIGHLIGHT + kind);
  if (!(highlight instanceof Highlight)) {
    highlight = new Highlight();
    all.set(HIGHLIGHT + kind, highlight);
  }
  highlight.clear();
  for (const range of ranges) highlight.add(range);
}

/** The text each mark covers now. */
export function marks(): Record<Kind, string[]> {
  const text = (r: Range): string => (r.collapsed ? "" : r.toString());
  return { line: marked.line.map(text), single: marked.single.map(text), focus: marked.focus.map(text) };
}

/** Where a name is on a drawn line, as whole words: what underlines each name of the cursor line. */
export function occurrences(row: Element, name: string): Range[] {
  const { parts, text } = lineParts(row);
  const whole = new RegExp(`(?<![\\p{L}\\p{N}_$])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}_$])`, "gu");
  return [...text.matchAll(whole)].map((m) => rangeOver(parts, m.index!, m.index! + m[0].length));
}

/** The marks on the page: their rules where the code is drawn, now and as code blocks are added, and their highlights, the strongest named last. */
export function installMarks(): void {
  const style = (root: ShadowRoot | HTMLElement): void => {
    if (root.querySelector(`style[${STYLE}]`)) return;
    const el = document.createElement("style");
    el.setAttribute(STYLE, "");
    el.textContent = MARK_CSS;
    root.appendChild(el);
  };
  const sweep = (): void => document.querySelectorAll("diffs-container").forEach((host) => host.shadowRoot && style(host.shadowRoot));
  if (document.head) style(document.head);
  sweep();
  // a code block that came into the page before its element was defined has its shadow root only from then on
  if (typeof customElements !== "undefined" && typeof customElements.whenDefined === "function") void customElements.whenDefined("diffs-container").then(sweep);
  new MutationObserver((records) => {
    if (records.some((r) => [...r.addedNodes].some((n) => n instanceof Element && (n.localName === "diffs-container" || n.querySelector("diffs-container"))))) sweep();
  }).observe(document.documentElement, { childList: true, subtree: true });
  // of two marks on one name the one registered later wins
  const all = registry();
  if (!all) return;
  for (const kind of ["line", "single", "focus"] as const) {
    const name = HIGHLIGHT + kind;
    if (!(all.get(name) instanceof Highlight)) all.set(name, new Highlight());
  }
}

let tip: HTMLDivElement | null = null;

/** The note beside a word: where its definition is, and what the keys do. Asked for nothing, the note goes. */
export function note(what: { name: string; where: string } | null, range?: Range): void {
  if (!what) return void tip?.remove();
  tip ??= Object.assign(document.createElement("div"), { className: "nav-tip" });
  render(
    <>
      <div class="nav-tip-where">
        <b>{what.name}</b> {what.where}
      </div>
      <div class="nav-tip-keys">
        <kbd>gd</kbd> · <kbd>Ctrl+click</kbd> definition · <kbd>gu</kbd> · double-click usages
      </div>
    </>,
    tip,
  );
  if (!tip.isConnected) document.body.appendChild(tip);
  if (range) {
    // above the name, and inside the window on every side
    const box = range.getBoundingClientRect();
    const left = Math.max(8, Math.min(box.left, window.innerWidth - tip.offsetWidth - 8));
    const top = box.top - tip.offsetHeight - 8 >= 8 ? box.top - tip.offsetHeight - 8 : box.bottom + 8;
    tip.style.left = `${left}px`;
    tip.style.top = `${top}px`;
  }
}
