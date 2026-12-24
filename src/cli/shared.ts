import { usage, openContext, type Ctx } from "../core/context.ts";
import type { Role } from "../core/store/db.ts";
import { bool, str, type Parsed } from "./args.ts";

/** The repository and role a command works on, from `-C`, `--as` and `--author`: what every command, the core's or a module's, starts with. */
export async function contextOf(p: Parsed, defaultRole?: Role): Promise<Ctx> {
  const as = str(p, "as");
  if (as && as !== "reviewer" && as !== "agent") throw usage("--as must be reviewer or agent");
  return openContext({
    cwd: str(p, "repo") ?? process.cwd(),
    role: (as as Role | undefined) ?? (process.env.STET_ROLE ? undefined : defaultRole),
    author: str(p, "author"),
  });
}

let pending: Promise<unknown> = Promise.resolve();

// Not Bun.write(Bun.stdout): once process.stdout or process.stderr is touched, Bun makes a piped fd
// non-blocking, and Bun.write answers a short write by writing the whole text again from its start.
export function out(text: string, stream: NodeJS.WriteStream = process.stdout): void {
  const line = text.endsWith("\n") ? text : text + "\n";
  pending = pending.then(() => new Promise<void>((resolve, reject) => {
    // A reader that went away early (`stet ... | head`) ends the output, not the process with a trace.
    // On a failed write the stream emits "error" after the callback, so the listener stays then.
    const done = (e?: Error | null) => {
      if (!e) stream.off("error", done);
      if (!e || (e as NodeJS.ErrnoException).code === "EPIPE") resolve();
      else reject(e);
    };
    stream.on("error", done);
    stream.write(line, done);
  }));
}

export function flushOutput(): Promise<unknown> {
  return pending;
}

/** A command's data: JSON when piped or with `--json`, else the text a person reads. */
export function emit(p: Parsed, data: unknown, text?: () => string): void {
  if (bool(p, "json") || !process.stdout.isTTY || !text) out(JSON.stringify(data, null, 2));
  else out(text());
}
