#!/usr/bin/env bun
// A tree-sitter for the tests: it answers with trees the real CLI printed for the samples in ../fixtures, chosen by
// the `tree-fixture: <name>` first line of the file it is given, else by the language. The tests run `bin/tree-sitter`
// (see tool.ts), a shell wrapper around this file; STUB_* in the environment makes it fail as a real one can.
import { appendFileSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";

const FIXTURES = join(import.meta.dirname, "..", "fixtures");

/** The sample whose tree answers for a language when the file names none: `stet nav status` parses a probe. */
const ANY: Record<string, string> = { typescript: "ts-util", tsx: "tsx-view", javascript: "js-format", python: "py-geometry", kotlin: "kt-main" };

const args = process.argv.slice(2);
const sleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

if (args[0] === "--version") {
  console.log(`tree-sitter ${process.env.STUB_VERSION ?? "0.26.9"}`);
  process.exit(0);
}
if (args[0] === "parse" && args[1] === "--help") {
  // a tree-sitter before 0.26 has no --lib-path
  console.log(process.env.STUB_NO_LIB ? "Usage: tree-sitter parse [OPTIONS] [PATHS]..." : "Usage: tree-sitter parse [OPTIONS] [PATHS]...\n\nOptions:\n  --lib-path <PATH>  Path to a grammar dynamic library");
  process.exit(0);
}
if (args[0] === "parse") {
  const option = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const lib = option("--lib-path")!;
  const lang = option("--lang-name") ?? basename(lib).replace(/\.(so|dylib|dll)$/, "");
  const file = args.at(-1)!;
  // STUB_LOG names a file every parse is written to, with when it began and ended: the tests count and time them
  const log = process.env.STUB_LOG;
  const note = (what: string) => {
    // a log that cannot be written is no reason to fail a parse: another test may have left the name behind
    try {
      if (log) appendFileSync(log, `${what} ${lang} ${Date.now()}\n`);
    } catch {
      // not this test's log
    }
  };
  note("start");
  const done = () => note("end");
  process.once("exit", done);
  const ms = Number(process.env.STUB_SLEEP_MS ?? 0);
  if (ms) sleep(ms);
  if ((process.env.STUB_BAD ?? "").split(",").includes(basename(lib))) {
    console.error(`Failed to load language 'tree-sitter-${lang}': dlopen(${lib}): cannot open shared object file: No such file or directory`);
    process.exit(2);
  }
  const text = readFileSync(file, "utf8");
  const name = /^\s*(?:\/\/|#) tree-fixture: ([\w-]+)/.exec(text)?.[1] ?? ANY[lang] ?? lang;
  const lines = readFileSync(join(FIXTURES, `${name}.tree`), "utf8").replace(/\n$/, "").split("\n");
  // the real CLI ends with a line of statistics when the file would not parse whole, and exits 1 then
  const summary = lines.at(-1)!.includes("\tParse:") ? lines.pop()!.replace(/^[^\t]*/, file) : null;
  process.stdout.write(`${lines.join("\n")}\n`);
  if (summary) process.stdout.write(`${summary}\n`);
  process.exit(summary ? 1 : 0);
}
console.error(`unknown command: ${args.join(" ")}`);
process.exit(1);
