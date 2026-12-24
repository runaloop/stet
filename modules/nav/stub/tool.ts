import { chmodSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const FIXTURES = join(import.meta.dirname, "..", "fixtures");

/**
 * A `tree-sitter` the tests can name in STET_TREE_SITTER: a shell wrapper of ./tree-sitter.ts in `dir`, which is made.
 * The grammars are empty files of the languages' names in `dir/grammars`; `dir/data` is an empty data directory.
 */
export function stubTool(dir: string, langs: string[]): { tool: string; grammars: string; dataHome: string } {
  mkdirSync(join(dir, "bin"), { recursive: true });
  const tool = join(dir, "bin", "tree-sitter");
  writeFileSync(tool, `#!/bin/sh\nexec bun ${JSON.stringify(join(import.meta.dirname, "tree-sitter.ts"))} "$@"\n`);
  chmodSync(tool, 0o755);
  const grammars = join(dir, "grammars");
  mkdirSync(grammars, { recursive: true });
  for (const l of langs) writeFileSync(join(grammars, `${l}.so`), "");
  const dataHome = join(dir, "data");
  mkdirSync(dataHome, { recursive: true });
  return { tool, grammars, dataHome };
}

/** A file of ../fixtures: `ts-util.tree` is what the real CLI printed for ts-util.ts. */
export const fixture = (file: string): string => readFileSync(join(FIXTURES, file), "utf8");

/** The file a sample is: `ts-util` is ts-util.ts, whose tree the real CLI printed is ts-util.tree. */
export function sampleName(name: string): string {
  const file = readdirSync(FIXTURES).find((f) => f.startsWith(`${name}.`) && !f.endsWith(".tree"));
  if (!file) throw new Error(`no sample '${name}' in modules/nav/fixtures`);
  return file;
}

/** The source of a sample and its bytes. */
export function sampleText(name: string): string {
  return fixture(sampleName(name));
}

export const sample = (name: string): Uint8Array => new TextEncoder().encode(sampleText(name));
