import type { Problem, ProblemCode } from "./types.ts";

export type Parts = Record<string, string | number | boolean | null | undefined>;

/** Why a lookup could not run, with what its message and hint are made of. */
export class NavProblem extends Error {
  constructor(
    readonly code: ProblemCode,
    readonly parts: Parts = {},
  ) {
    super(code);
    this.name = "NavProblem";
  }
}

export type { Problem, ProblemCode };

const fmt = (s: string, p: Parts) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(p[k] ?? ""));
/** A file's size as a person reads it: bytes up to a kilobyte, kilobytes up to a megabyte, then megabytes. */
const size = (n: number) => (n < 1024 ? `${n} bytes` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1).replace(/\.0$/, "")} MB`);

/**
 * The message and the hint of each problem are made here, from the parts each place knows, so that the page,
 * `stet nav def` and `stet nav status` say the same.
 */
const MESSAGE: Record<ProblemCode, (p: Parts) => string> = {
  no_tool: (p) => `${p.tool ? `tree-sitter is not at ${p.tool}, as STET_TREE_SITTER says` : "tree-sitter is not installed, or not on the server's PATH"}: a name cannot be followed to its definition.`,
  old_tool: (p) => `tree-sitter ${p.version ?? ""} at ${p.tool} cannot load a grammar built for it (--lib-path).`,
  no_grammar: (p) => `No tree-sitter grammar for ${p.title} (${p.grammar}.${p.lib}): names in ${p.ext} files stay where they are. ${p.dirs ? `Looked in: ${p.dirs}.` : "No directory of grammars was found."}`,
  no_rules: (p) => `${p.grammar}.${p.lib} ${p.installed ? "is installed" : "is not installed either"}, and this stet has no definition rules for ${p.title} yet.`,
  unknown_language: (p) => `stet does not know the language of ${p.ext} files.`,
  bad_grammar: (p) => `${p.file} does not load: ${p.error}`,
  too_large: (p) => `${p.path} is ${size(Number(p.bytes))}: over the ${size(Number(p.max) * 1048576)} a file may have to be parsed.`,
  not_text: (p) => `${p.path} is not a text file.`,
  failed: (p) => (p.timedOut ? `tree-sitter did not finish on ${p.path} in ${p.seconds} s and was stopped.` : `tree-sitter failed on ${p.path}: ${p.error}`),
};

const HINT: Record<ProblemCode, (p: Parts) => string | null> = {
  no_tool: () =>
    [
      "Install it (npm i -g tree-sitter-cli, brew install tree-sitter or cargo install tree-sitter-cli) and try again.",
      "When it is somewhere the server's PATH does not reach (nix, homebrew, fnm), point stet at it:",
      "    STET_TREE_SITTER=/path/to/tree-sitter stet serve",
      "`stet nav status` says what was found.",
    ].join("\n"),
  old_tool: () =>
    ["Install a newer tree-sitter (0.26 loads a grammar) or point stet at one that does:", "    STET_TREE_SITTER=/path/to/tree-sitter stet serve", "then start the server again."].join("\n"),
  no_grammar: (p) =>
    [
      "Add a grammar, either way:",
      `  In Neovim with nvim-treesitter: :TSInstall ${p.grammar}. It lands where stet looks: ${p.nvimDir}`,
      "  With the tree-sitter CLI, which needs a C compiler:",
      `    git clone https://github.com/tree-sitter/tree-sitter-${p.grammar}`,
      `    tree-sitter build -o ${p.ownDir}/${p.grammar}.${p.lib} tree-sitter-${p.grammar}`,
      `${p.ownDir} is stet's own directory; it is looked in without any setting.`,
      "A grammar added now works on the next gd; nothing to restart. Other directories: STET_GRAMMARS=<dir> stet serve",
    ].join("\n"),
  no_rules: (p) => `Languages with definition rules: ${p.rules}. Adding a language is an entry in modules/nav/langs.ts.`,
  unknown_language: (p) => `Files stet can follow names in: ${p.rules}. These it knows without rules yet: ${p.known}.`,
  bad_grammar: () =>
    "Rebuild it with your tree-sitter (tree-sitter build in the grammar's repository), or point STET_GRAMMARS at a directory with a grammar built for it:\n    STET_GRAMMARS=<dir> stet serve",
  too_large: () => null,
  not_text: () => null,
  failed: () => "`stet nav status` checks the tool and the grammars.",
};

/** The message and the hint of a problem. */
export function describe(e: NavProblem): Problem {
  return { code: e.code, message: MESSAGE[e.code](e.parts), hint: HINT[e.code](e.parts) };
}
