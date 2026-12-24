import type { Dir, Tool } from "./engine.ts";
import type { DefKind } from "./langs.ts";

/** Why a lookup could not run. */
export type ProblemCode = "no_tool" | "old_tool" | "no_grammar" | "no_rules" | "unknown_language" | "bad_grammar" | "too_large" | "not_text" | "failed";

export interface Problem {
  code: ProblemCode;
  /** What is the matter, in one sentence. */
  message: string;
  /** What to do about it, when the reader can; lines that start with four spaces are commands. */
  hint: string | null;
}

/** A definition: where it is declared, and through which step it was found. */
export interface Target {
  path: string;
  line: number;
  /** The last line of what is declared. */
  end: number;
  kind: DefKind;
  name: string;
  /** `file`: in the open file; `import`: in a file it imports; `tree`: elsewhere in the tree. */
  via: "file" | "import" | "tree";
}

/** A name asked about and what was found for it. */
export interface Word {
  name: string;
  /** Byte column in the line asked about; 0 for a name given outright. */
  col: number;
  /** The name is itself a declaration, on the line asked about. */
  here: boolean;
  /** The line of this file where the function around the line binds the name, when it is a local or a parameter of it: then the same name elsewhere is another thing, and no answer. */
  local?: number;
  targets: Target[];
  truncated: boolean;
}

export interface DefsInput {
  sha: string;
  path: string;
  /** From 1. */
  line: number;
  /** The name, when the caller knows it; else every name of the line is asked about. */
  name?: string;
}

/** What a lookup answers: `GET /api/nav/defs` and `stet nav def`. */
export interface DefsDto {
  path: string;
  sha: string;
  language: string | null;
  words: Word[];
  /** Why nothing could be looked up, when the lookup itself could not run. */
  problem: Problem | null;
  ms: number;
}

export interface GrammarStatus {
  language: string;
  title: string;
  /** The grammar found for it, or null. */
  file: string | null;
  /** Whether a small file of the language parses with it; null when there is nothing to try. */
  loads: boolean | null;
  error: string | null;
}

/** What `stet nav status` says and `GET /api/nav/status` returns. */
export interface NavStatusDto {
  tool: (Tool & { asked: string | null }) | null;
  /** Why nothing can be looked up, when the tool is missing or cannot load a grammar. */
  problem: Problem | null;
  /** stet's own directory, there or not. */
  ownDirectory: string;
  directories: Dir[];
  grammars: GrammarStatus[];
  /** Languages stet names without having rules for: whether their grammar is installed. */
  known: { extension: string; title: string; grammar: string; installed: boolean }[];
}
