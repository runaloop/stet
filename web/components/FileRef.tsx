import type { ComponentChildren } from "preact";
import { linesText, type FileRef } from "../../src/ui/filerefs.ts";
import { branchRoute, chooseFile, deletedFile, openFileRef, targetsOf, type MessageCode } from "../filerefs.ts";
import { plainClick } from "../lib/route.ts";
import { link } from "../state.ts";
import { placeCard } from "./Bits.tsx";

/** A file a message names, as a link once it names files of the review: one opens over the code, several in the finder. */
export function FileRefLink({ r, from, label }: { r: FileRef; from: MessageCode; label?: ComponentChildren }) {
  const paths = targetsOf(r);
  if (!paths?.length) return <>{label ?? r.text}</>;
  const lines = linesText(r);
  const where = `${lines ? ` · ${r.start === r.end ? "line" : "lines"} ${lines}` : ""}${r.column ? `, column ${r.column}` : ""}`;
  const compact = `${r.path.slice(r.path.lastIndexOf("/") + 1)}${lines ? `:${lines.replace("–", "-")}` : ""}${r.column ? `:${r.column}` : ""}`;
  const context = `${from.version ? `v${from.version}` : "before v1"}${from.snapshot ? `, snapshot ${from.snapshot}` : ""}`;
  if (paths.length > 1) {
    const pick = (e: MouseEvent) => {
      if (!plainClick(e)) return;
      e.preventDefault();
      chooseFile(paths, r, from);
    };
    return (
      <span class="fref" onMouseEnter={placeCard} onFocusIn={placeCard}>
        <a href="#" onClick={pick} aria-description={`${r.path}${where}; ${paths.length} matching files; choose a file at the message's code (${context})`}>{label ?? compact}</a>
        <span class="tref-card" role="tooltip" aria-hidden="true">
          <span><b>{r.path}</b>{where}</span>
          <span class="tref-title">{paths.length} files have this name: a click lets you pick one</span>
          {paths.slice(0, 5).map((p) => <span class="fref-path">{p}</span>)}
          {paths.length > 5 ? <span class="fref-path">…</span> : null}
        </span>
      </span>
    );
  }
  const path = paths[0]!;
  const open = () => void openFileRef(path, r, from);
  const target = branchRoute(path, r, from);
  const description = `${path}${where}; ${deletedFile(path) ? "the branch deletes this file; opens its last available source" : "opens the thread's code as it was when this was written"} (${context})`;
  return (
    <span class="fref" onMouseEnter={placeCard} onFocusIn={placeCard}>
      <a {...(target ? link(target, open) : { href: "#", onClick: (e: MouseEvent) => plainClick(e) && (e.preventDefault(), open()) })} aria-description={description}>{label ?? compact}</a>
      <span class="tref-card" role="tooltip" aria-hidden="true">
        <span><b>{path}</b>{where}</span>
        <span class="tref-title">{deletedFile(path) ? "the branch deletes this file: opens its last available source" : "opens the code of this message"} ({context})</span>
      </span>
    </span>
  );
}
