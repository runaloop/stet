import type { OutdatedReason, ThreadDetail, TimelineStepDto } from "../core/types.ts";
import { rangeWasReplaced } from "./region.ts";

export type DiffBase = "then" | "prev";

export function clampStep(detail: ThreadDetail, step: number | null): number {
  const last = detail.timeline.length - 1;
  if (step === null || step > last) return last;
  return Math.max(0, step);
}

export function diffPair(detail: ThreadDetail, selected: number, base: DiffBase): { from: TimelineStepDto; to: TimelineStepDto } | null {
  const to = detail.timeline[selected];
  if (!to || selected === 0) return null;
  let fromIndex = base === "then" ? 0 : selected - 1;
  while (fromIndex > 0 && !detail.timeline[fromIndex]!.range) fromIndex--;
  return { from: detail.timeline[fromIndex]!, to };
}

export function stateTone(state: string): "ok" | "info" | "warn" | "bad" {
  if (state === "outdated") return "bad";
  if (state === "changed") return "warn";
  if (state === "moved") return "info";
  return "ok";
}

/** Keep the first loss's evidence after the last known location, including after restoration. */
export function missingThreadCode(detail: Pick<ThreadDetail, "timeline">, selected: number): {
  kind: "deleted" | "unlocated";
  at: TimelineStepDto;
  previous: TimelineStepDto;
} | null {
  const target = detail.timeline[selected];
  if (!target || (target.range && target.path)) return null;
  const before = detail.timeline.slice(0, selected + 1);
  const firstLost = before.findLastIndex((s) => s.range && s.path) + 1;
  const at = before[firstLost]!;
  const previous = before.slice(0, firstLost).reverse().find((s) => s.range && s.path) ?? detail.timeline[0]!;
  return { kind: at.reason === "file-deleted" || at.reason === "lines-deleted" ? "deleted" : "unlocated", at, previous };
}

/** The boundary of the current replacement, rather than an earlier removal followed by restoration. */
export function replacementTransition(detail: Pick<ThreadDetail, "timeline">, selected: number, contents: readonly (string | null | undefined)[]): {
  from: TimelineStepDto;
  to: TimelineStepDto;
} | null {
  const original = contents[0];
  const range = detail.timeline[0]?.range;
  if (original == null || !range) return null;
  for (let i = selected; i > 0; i--) {
    const current = contents[i];
    const previous = contents[i - 1];
    // Missing or unreadable snapshots cannot prove which transition removed the code.
    if (current == null || previous == null || !rangeWasReplaced(original, current, range)) return null;
    if (!rangeWasReplaced(original, previous, range)) return { from: detail.timeline[i - 1]!, to: detail.timeline[i]! };
  }
  return null;
}

const OUTDATED: Record<OutdatedReason, string> = {
  "file-deleted": "the file was deleted",
  "lines-deleted": "its lines were deleted",
  "text-not-found": "its lines were changed past recognition",
  ambiguous: "its lines now match more than one place",
  binary: "the file became binary",
  rewritten: "the file was rewritten",
};

/** Why a thread's code is gone, in words: the web's "the commented code is gone", with the reason after it. */
export function outdatedText(reason: OutdatedReason | undefined, at: string): string {
  return `the commented code is gone at ${at}${reason ? `: ${OUTDATED[reason]}` : ""}`;
}
