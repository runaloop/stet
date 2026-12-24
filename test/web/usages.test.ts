import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
// a type only: it is gone when the file runs, so the page's code still loads after the test DOM is
import type { CaretDocument } from "../../web/usages.ts";

GlobalRegistrator.register({ url: "http://127.0.0.1:4000/" });
afterAll(() => GlobalRegistrator.unregister());
// the page's code is loaded after the test DOM is: loaded before, it would keep what it made without a window
const { lineParts, rangeOver, selectName, wordAt } = await import("../../web/usages.ts");

/** Where the point of the screen is, as a browser with the caret API says of it: happy-dom has none, so each test says. */
let caret: { offsetNode: Node; offset: number } | null = null;
Object.assign(document, { caretPositionFromPoint: () => caret });
type Point = Parameters<typeof wordAt>[0];

/** A drawn line of code, as the page draws it: syntax colouring splits it into spans. */
function line(html: string): { el: Element; text: Text } {
  const el = document.createElement("div");
  el.innerHTML = html;
  document.body.appendChild(el);
  return { el, text: el.firstChild as Text };
}
/** The caret before the character number `at` of the line's one text node. */
const before = (text: Text, at: number, el: Element): [Point, Element] => {
  caret = { offsetNode: text, offset: at };
  return [{ clientX: 10, clientY: 10, path: [el] }, el];
};
/** The word at the point, with the line as the event's path. */
const word = (text: Text, at: number, el: Element, chars?: RegExp, min?: number) => wordAt(...before(text, at, el), chars, min);

beforeEach(() => {
  document.body.innerHTML = "";
  caret = null;
  window.getSelection()?.removeAllRanges();
});

describe("the word at a point of the screen", () => {
  test("the word the caret of the point is in, as text and as the range it takes", () => {
    const { el, text } = line("  const twice = helper(n);");
    expect(word(text, 17, el)).toMatchObject({ word: "helper" });
    expect(word(text, 16, el)?.word).toBe("helper");
    // at the end of the line the caret is after its last character: the word is the one before
    const end = line("  helper");
    expect(word(end.text, 8, end.el)?.word).toBe("helper");
    expect(word(text, 8, el)?.word).toBe("twice");
    expect(word(text, 2, el)?.word).toBe("const");
  });

  test("the browser sets the caret before the character under the point: over the bracket that ends a name, the name is the one", () => {
    const { el, text } = line("  const twice = helper(n);");
    expect(word(text, 22, el)?.word).toBe("helper");
    // over the bracket that comes before a name, the name is the one after it
    expect(word(text, 23, el)).toBeNull();
    expect(word(text, 23, el, undefined, 1)?.word).toBe("n");
    // over a space there is no name: neither the one before nor the one after
    expect(word(text, 7, el)).toBeNull();
    expect(word(text, 15, el)).toBeNull();
    expect(word(text, 0, el)).toBeNull();
  });

  test("a name that a wrapped line breaks in two is one word across the spans", () => {
    const { el } = line("<span>  const total = popCo</span><span>unt(items);</span>");
    const [last] = [...el.querySelectorAll("span")].slice(-1);
    const text = last!.firstChild as Text;
    expect(word(text, 1, el)).toMatchObject({ word: "popCount" });
    expect(word(text, 9, el)?.word).toBe("items");
  });

  test("the characters a name is made of are the caller's: a double-click stops at the dot and at the dollar, a name of the code goes on", () => {
    const { el, text } = line("  const total = util.items[$$loader]");
    expect(word(text, 18, el)?.word).toBe("util");
    expect(word(text, 18, el, /[\p{L}\p{N}_$.]/u)?.word).toBe("util.items");
    expect(word(text, 30, el, /[\p{L}\p{N}_$]/u)?.word).toBe("$$loader");
    expect(word(text, 30, el)?.word).toBe("loader");
  });

  test("a point outside the line, or a browser that cannot say where the point is: no word", () => {
    const { el, text } = line("  const twice = helper(n);");
    const other = line("other");
    caret = { offsetNode: other.text, offset: 2 };
    expect(wordAt({ clientX: 10, clientY: 10, path: [el] }, el)).toBeNull();
    const api = (document as CaretDocument).caretPositionFromPoint;
    Reflect.deleteProperty(document, "caretPositionFromPoint");
    expect(word(text, 17, el)).toBeNull();
    (document as CaretDocument).caretPositionFromPoint = api;
  });

  test("the range over a line's text by character offsets", () => {
    const { el } = line("<span>  const total</span> = <b>popCount</b>(items);");
    const { parts, text } = lineParts(el);
    expect(text).toBe("  const total = popCount(items);");
    expect(parts.map((p) => [p.start, p.node.data])).toEqual([
      [0, "  const total"],
      [13, " = "],
      [16, "popCount"],
      [24, "(items);"],
    ]);
    expect(rangeOver(parts, 0, text.length).toString()).toBe(text);
    expect(rangeOver(parts, 16, 24).toString()).toBe("popCount");
    expect(rangeOver(parts, 13, 16).toString()).toBe(" = ");
  });

  test("selectName selects the whole name where the point is, and returns it", () => {
    const { el } = line("<span>  const total = popCo</span><span>unt(items);</span>");
    const [last] = [...el.querySelectorAll("span")].slice(-1);
    const text = last!.firstChild as Text;
    caret = { offsetNode: text, offset: 1 };
    const path: EventTarget[] = [text, last!, el, document.body, document, window];
    expect(selectName({ clientX: 10, clientY: 10, composedPath: () => path } as unknown as MouseEvent, path, el)).toBe("popCount");
    expect(window.getSelection()?.toString()).toBe("popCount");
    // nothing under the point: nothing is selected
    caret = { offsetNode: text, offset: 10 };
    expect(selectName({ clientX: 10, clientY: 10, composedPath: () => path } as unknown as MouseEvent, path, el)).toBeNull();
    expect(window.getSelection()?.toString()).toBe("popCount");
  });
});
