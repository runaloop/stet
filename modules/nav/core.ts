import { str } from "../../src/cli/args.ts";
import { contextOf, emit } from "../../src/cli/shared.ts";
import { requireReview, usage } from "../../src/core/context.ts";
import type { CommandSpec, ModuleRoute, ModuleSpec } from "../../src/core/module.ts";
import { definitionsIn, type DefsDto } from "./defs.ts";
import { Engine } from "./engine.ts";
import { describe, NavProblem } from "./problems.ts";
import { detectNavigation, status, type NavStatusDto } from "./status.ts";

let shared: Engine | null = null;
/** The engine of this process; it reads the environment the first time it is asked for. */
const engine = (): Engine => (shared ??= new Engine());
const available = detectNavigation(engine);

/** A name as a language lets one be written. */
const NAME = /^[\p{L}_$][\p{L}\p{N}_$#]{0,127}$/u;

const defs: ModuleRoute = {
  method: "GET",
  path: "/defs",
  async handle(ctx, _req, url) {
    const q = url.searchParams;
    const sha = q.get("sha") ?? "";
    const path = q.get("path") ?? "";
    const name = q.get("name");
    const line = Number(q.get("line"));
    if (!/^[0-9a-f]{7,64}$/.test(sha)) throw usage("bad sha");
    if (!path || path.startsWith("/") || path.split("/").includes("..")) throw usage("bad path");
    if (!Number.isInteger(line) || line < 1) throw usage("line must be a line number");
    if (name !== null && !NAME.test(name)) throw usage("name must be a name");
    return definitionsIn({ engine: engine(), cwd: ctx.repo.cwd }, { sha, path, line, ...(name !== null ? { name } : {}) });
  },
};

const state: ModuleRoute = {
  method: "GET",
  path: "/status",
  async handle() {
    return status(engine());
  },
};

const VIA = { file: "this file", import: "imported", tree: "in the tree" } as const;

export function statusText(s: NavStatusDto): string {
  const lines = [
    s.tool ? `tree-sitter ${s.tool.version ?? "(version unknown)"} at ${s.tool.path}${s.tool.loadsGrammar ? "" : " (cannot load a grammar)"}` : "tree-sitter: not found",
  ];
  if (s.problem) lines.push(s.problem.message, ...(s.problem.hint ? [s.problem.hint] : []));
  lines.push(`grammars looked for in: ${s.directories.map((d) => `${d.path}${d.exists ? "" : " (not there)"} [${d.source}]`).join(", ") || "none"}`);
  lines.push(`grammars: ${s.grammars.map((g) => `${g.title}: ${g.file ? (g.loads === false ? "does not load" : g.loads ? "ok" : "not tried") : "missing"}`).join(" · ")}`);
  const errors = s.grammars.filter((g) => g.error);
  for (const e of errors) lines.push(`${e.title}: ${e.error}`);
  const known = s.known.filter((k) => k.installed);
  if (known.length) lines.push(`installed, without rules yet: ${known.map((k) => k.title).join(", ")}`);
  return lines.join("\n");
}

export function defsText(d: DefsDto): string {
  if (d.problem) return [d.problem.message, d.problem.hint ?? ""].filter(Boolean).join("\n");
  return d.words
    .flatMap((w) =>
      w.targets.length
        ? w.targets.map((t) => `${t.name}  ${t.kind}  ${t.path}:${t.line}${t.end > t.line ? `-${t.end}` : ""}  (${VIA[t.via]})${w.truncated ? "  …" : ""}`)
        : w.here
          ? [`${w.name}: this line declares it`]
          : w.local !== undefined
            ? [`${w.name}: a local of this function, declared on line ${w.local}`]
            : [`no declaration of ${w.name} found`],
    )
    .join("\n");
}

const navStatus: CommandSpec = {
  name: "nav status",
  section: "Tools",
  usage: "  nav status                                   the tree-sitter and the grammars found, and how to add one\n",
  options: {},
  async run(p) {
    await contextOf(p);
    const s = await status(engine());
    emit(p, s, () => statusText(s));
  },
};

const navDef: CommandSpec = {
  name: "nav def",
  section: "Tools",
  usage:
    "  nav def <path>:<line> [--name <name>] [--at <ref>]\n" +
    "                                                 where a name is declared, by syntax (tree-sitter): in the file,\n" +
    "                                                 then in the files it imports, then in the whole tree. A line\n" +
    "                                                 without --name: every name on it. --at: a version, latest by\n" +
    "                                                 default. Exit 2 when nothing is found\n",
  options: { name: { type: "string" }, at: { type: "string" } },
  async run(p) {
    const arg = p.positionals[0];
    const m = /^(.*):(\d+)$/.exec(arg ?? "");
    if (!arg || !m) throw usage("usage: stet nav def <path>:<line> [--name <name>] [--at <ref>]");
    const line = Number(m[2]);
    if (line < 1) throw usage("line must be a line number");
    const name = str(p, "name");
    if (name !== undefined && !NAME.test(name)) throw usage("--name must be a name");
    const ctx = await contextOf(p);
    const review = await requireReview(ctx, str(p, "branch"));
    // loaded here, not above: the service brings the list of modules, and the list brings this file, which the
    // build and its check import first
    const svc = await import("../../src/core/service.ts");
    const at = await svc.resolveRef(ctx, review, str(p, "at") ?? "latest");
    const d = await definitionsIn({ engine: engine(), cwd: ctx.repo.cwd }, { sha: at.sha, path: await svc.normalizePath(ctx, m[1]!), line, ...(name !== undefined ? { name } : {}) });
    emit(p, { ...d, at: { ref: at.ref, label: at.label } }, () => defsText(d));
    return d.words.some((w) => w.targets.length) ? 0 : 2;
  },
};

export default {
  id: "nav",
  label: "go to the definition of a name with tree-sitter (gd, Ctrl+click)",
  default: "auto",
  detect: async (command) => command === navStatus.name || ((!command || command === navDef.name) && await available()),
  experimental: true,
  routes: [defs, state],
  cli: [navStatus, navDef],
} satisfies ModuleSpec;
