import type { SelectionSide } from "@pierre/diffs";
import { drawnLines } from "./marks.ts";

interface ExpandableDiff {
  expandHunk(index: number, direction: "up" | "down" | "both", count?: number): void;
  getLinePosition?(line: number, side: SelectionSide): { top: number } | undefined;
}

function scrollBox(file: HTMLElement): HTMLElement {
  for (let box = file.parentElement; box; box = box.parentElement) {
    if (/^(auto|scroll)$/.test(getComputedStyle(box).overflowY)) return box;
  }
  return document.scrollingElement as HTMLElement;
}

/** Prefer the changed line the reader is looking at, even after an earlier click has revealed context beside it. */
function visibleAnchor(file: HTMLElement, box: HTMLElement) {
  const bounds = box.getBoundingClientRect();
  const header = file.shadowRoot?.querySelector("[data-diffs-header]")?.getBoundingClientRect();
  const top = Math.max(0, bounds.top, header?.bottom ?? 0);
  const bottom = Math.min(innerHeight, bounds.bottom);
  const middle = (top + bottom) / 2;
  let best: { side: SelectionSide; line: number; top: number; changed: boolean; distance: number } | undefined;
  for (const { el, at } of drawnLines(file)) {
    const rect = el.getBoundingClientRect();
    if (!rect.height || rect.bottom <= top || rect.top >= bottom) continue;
    const changed = el.getAttribute("data-line-type")?.startsWith("change-") === true;
    const distance = Math.abs(rect.top + rect.height / 2 - middle);
    if (!best || (changed !== best.changed ? changed : distance < best.distance)) {
      const [side, line] = at[0]!;
      best = { side, line, top: rect.top, changed, distance };
    }
  }
  return best;
}

/** Handle both halves of a separator, including the empty half of a split diff. */
export function bindContextBars(host: HTMLElement, instance: (file: HTMLElement) => ExpandableDiff | undefined, footer?: HTMLElement): () => void {
  let stopPin: (() => void) | undefined;
  let releaseSpace: (() => void) | undefined;
  const reset = () => {
    stopPin?.();
    releaseSpace?.();
    releaseSpace = undefined;
    window.removeEventListener("hashchange", reset);
  };
  const click = (event: MouseEvent) => {
    const path = event.composedPath();
    const bar = path.find((el): el is HTMLElement => el instanceof HTMLElement && el.matches("[data-separator][data-expand-index]"));
    if (!bar) return;
    const file = (bar.getRootNode() as ShadowRoot).host as HTMLElement;
    const diff = instance(file);
    if (!diff) return;
    event.stopPropagation();
    window.addEventListener("hashchange", reset);
    stopPin?.();

    const button = path.find((el): el is HTMLElement => el instanceof HTMLElement && el.hasAttribute("data-expand-button"));
    const all = event.shiftKey || !!button?.hasAttribute("data-expand-all-button");
    const direction = button?.hasAttribute("data-expand-up") || bar.hasAttribute("data-separator-last") ? "up"
      : button?.hasAttribute("data-expand-down") || bar.hasAttribute("data-separator-first") ? "down" : "both";

    const box = scrollBox(file);
    const anchor = visibleAnchor(file, box);
    if (anchor) {
      // If the whole diff fits, expansion above the edit needs the existing blank space below it to stay
      // scrollable. Otherwise scrollTop hits its maximum before the edit gets back to its original position.
      const tail = footer ?? box.lastElementChild;
      if (tail instanceof HTMLElement && bar.getBoundingClientRect().top < anchor.top && box.scrollHeight <= box.clientHeight + 1) {
        const blank = box.getBoundingClientRect().bottom - tail.getBoundingClientRect().bottom - box.clientTop;
        if (blank > 0) {
          const original = tail.style.paddingBottom;
          releaseSpace ??= () => { tail.style.paddingBottom = original; };
          tail.style.paddingBottom = `${parseFloat(getComputedStyle(tail).paddingBottom) + blank}px`;
        }
      }
      // Hydration, highlighting and line wrapping can each change the layout after the click.
      const keep = () => {
        if (instance(file) !== diff) return stopPin?.();
        const row = drawnLines(file).find(({ at }) => at.some(([side, line]) => side === anchor.side && line === anchor.line));
        const layout = row ? undefined : diff.getLinePosition?.(anchor.line, anchor.side);
        const y = row?.el.getBoundingClientRect().top ?? (layout && file.getBoundingClientRect().top + layout.top);
        if (y !== undefined && Math.abs(y - anchor.top) >= 1) box.scrollTop += y - anchor.top;
      };
      const observer = new ResizeObserver(keep);
      observer.observe(file);
      const controller = new AbortController();
      const stop = () => {
        observer.disconnect();
        controller.abort();
        stopPin = undefined;
      };
      for (const type of ["wheel", "pointerdown", "keydown", "touchstart", "resize"]) {
        window.addEventListener(type, stop, { capture: true, passive: true, signal: controller.signal });
      }
      stopPin = stop;
    }
    diff.expandHunk(Number(bar.dataset.expandIndex), all ? "both" : direction, all ? Infinity : undefined);
  };
  host.addEventListener("click", click, true);
  return () => {
    host.removeEventListener("click", click, true);
    reset();
  };
}
