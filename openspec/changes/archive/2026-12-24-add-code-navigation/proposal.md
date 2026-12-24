# Proposal

## Why

Reviewing what an agent wrote means following names: a function the diff calls, a class the change extends. stet finds where a name is used (a double-click, `*`: `git grep`), but not where it is defined, so the reader opens files by hand or scans the list of uses. Telling a definition from a use takes syntax, which is what tree-sitter knows.

## What Changes

- An experimental module, `nav`, off by default: go to the definition of a name with `gd` or Ctrl/Cmd+click, in the Changes page's diff, a thread's code and a file preview. The definition opens in the preview, as a jump.
- Definitions come from the tree-sitter installed on the machine. Its CLI runs as a child process of the server, with the native grammars an editor installed (nvim-treesitter, Helix). Nothing is bundled and no dependency is added.
- Where the tool and its grammars are looked for comes from the server's environment (`STET_TREE_SITTER`, `STET_GRAMMARS`) and from known directories, never from the repository's settings: a grammar is native code, and the agent writes those settings.
- A lookup goes through three steps in the tree of the version on screen: the open file, the files it imports, then the whole tree (`git grep`, each candidate confirmed by parsing). Several definitions are a choice.
- When a lookup cannot work for a reason the reader can fix, the answer says why and what to do, in the page, the CLI and the API alike. A grammar added while the server runs is picked up by the next `gd`.
- `stet nav status` says what was found, with the same hints; `stet nav def` gives the definitions as JSON. Both are for the terminal and for the agent.
- Modules can bring HTTP endpoints (`ModuleSpec.routes`, under `/api/<id>/`), and the page's handles say where a line element is.
- Definition rules for TypeScript, TSX, JavaScript (with JSX), Python and Kotlin. Another language is an entry in a table.

## Capabilities

### New Capabilities

- `code-navigation`: following a name to its definition in the tree of a version, with the tree-sitter of the machine.
- `module-endpoints`: the endpoints a module brings, served under `/api/<id>/` while the module is on.

### Modified Capabilities

None. Threads, versions, publication consent and the images module are unchanged.

## Impact

Code: `modules/nav/` (new), `src/core/module.ts`, `src/server/api.ts`, `src/cli/commands.ts` (the help's environment list), `web/modules.tsx`, `web/main.tsx`, `web/api.ts`, `web/usages.ts`, `web/compare.ts`, `web/views/Compare.tsx`, `web/views/ThreadDetail.tsx`, and the generated module lists. Tests come with each, with recorded tree-sitter output and a stand-in for the CLI; one test runs the real CLI where there is one.

Docs: README, docs/ui.md, SECURITY.md, openspec/README.md.

No dependency, no migration, nothing in `git status`, and nothing in the binary beyond the module's own code.
