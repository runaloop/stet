#!/usr/bin/env bun
import { main, reportError } from "./cli/commands.ts";
import { flushOutput } from "./cli/shared.ts";

const argv = process.argv.slice(2);
try {
  process.exitCode = await main(argv);
} catch (e) {
  process.exitCode = reportError(e, argv.includes("--json"));
}
await flushOutput();
