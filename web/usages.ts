import { searchInput, searchRegex, searchScope, sideTab } from "./compare.ts";
import { notify } from "./state.ts";

export function selectedWord(): string | null {
  const s = (window.getSelection()?.toString() ?? "").trim();
  return s && s.length <= 120 && !s.includes("\n") ? s : null;
}

const NAME_CHAR = /[\p{L}\p{N}_]/u;

export type CaretDocument = Document & {
  caretPositionFromPoint?: (x: number, y: number, options?: { shadowRoots?: ShadowRoot[] }) => { offsetNode: Node; offset: number } | null;
};

/** A point of the screen with the path of the event that put it there: enough to find the word under it. */
export interface Point {
  clientX: number;
  clientY: number;
  path: EventTarget[];
}

/** A double-click on a name in code, on any page, finds where it is used. */
export function onDoubleClick(e: MouseEvent): void {
  const path = e.composedPath();
  const line = path.find(
    (n): n is Element => n instanceof Element && (n.matches("[data-content] > [data-line]") || (n.matches("code, pre") && n.getRootNode() === document)),
  );
  if (!line || (e.target as Element).closest?.("textarea, input, button, a, .new-thread")) return;
  const w = selectName(e, path, line) ?? selectedWord();
  if (w && /^[\p{L}\w$.]{2,80}$/u.test(w)) findUsages(w);
}

/** Whether the browser can say which text a point of the screen is in, as selectName needs. */
export const hasCaret = (): boolean => typeof (document as CaretDocument).caretPositionFromPoint === "function";

/** The text nodes of a line, each with where it starts in the line's text: syntax colouring splits a line into spans. */
export function lineParts(line: Element): { parts: { node: Text; start: number }[]; text: string } {
  const parts: { node: Text; start: number }[] = [];
  let text = "";
  const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    parts.push({ node: n as Text, start: text.length });
    text += (n as Text).data;
  }
  return { parts, text };
}

/** A range over a line's text by character offsets, across those spans. */
export function rangeOver(parts: { node: Text; start: number }[], from: number, to: number): Range {
  const point = (i: number, end: boolean): [Node, number] => {
    let p = parts[0]!;
    for (const q of parts) if (end ? q.start < i : q.start <= i) p = q;
    return [p.node, i - p.start];
  };
  const range = document.createRange();
  range.setStart(...point(from, false));
  range.setEnd(...point(to, true));
  return range;
}

/**
 * The word at a point of the screen, as its text and the range it takes in the line, without selecting it.
 *
 * The browser picks the word from what is on screen, so a name that a wrapped line breaks in two ("popCo" | "unt")
 * comes out as the piece under the pointer: the word is taken whole from the line's text instead. The browser sets
 * the caret before the character under the point; when that character ends the word (`helper(`), it is the word
 * before the caret.
 */
export function wordAt(p: Point, line: Element, chars: RegExp = NAME_CHAR, min = 2): { word: string; range: Range } | null {
  const shadowRoots = p.path.filter((n): n is ShadowRoot => n instanceof ShadowRoot);
  const at = (document as CaretDocument).caretPositionFromPoint?.(p.clientX, p.clientY, { shadowRoots });
  if (!at || at.offsetNode.nodeType !== Node.TEXT_NODE || !line.contains(at.offsetNode)) return null;
  const { parts, text } = lineParts(line);
  const start = parts.find((q) => q.node === at.offsetNode)?.start;
  if (start === undefined) return null;
  let pos = start + at.offset;
  const under = text[pos];
  if (under === undefined || (!chars.test(under) && !/\s/u.test(under))) pos--;
  if (pos < 0 || !chars.test(text[pos]!)) return null;
  let from = pos;
  let to = pos + 1;
  while (from > 0 && chars.test(text[from - 1]!)) from--;
  while (to < text.length && chars.test(text[to]!)) to++;
  return to - from < min ? null : { word: text.slice(from, to), range: rangeOver(parts, from, to) };
}

/** The word at a point of the screen, selected in the page's selection, and returned; null when there is none. */
export function selectName(e: MouseEvent, path: EventTarget[], line: Element): string | null {
  const w = wordAt({ clientX: e.clientX, clientY: e.clientY, path }, line);
  if (!w) return null;
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(w.range);
  return w.word;
}

export function findUsages(word: string | null = selectedWord()): boolean {
  if (!word) {
    notify("select a name first: * then finds where it is used (a double-click on a name does both)");
    return true;
  }
  searchScope.value = "files";
  searchRegex.value = true;
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  searchInput.value = /^\w+$/.test(word) ? `\\b${escaped}\\b` : escaped;
  sideTab.value = "search";
  return true;
}
