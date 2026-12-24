# Tasks

## 1. The registry and the engine

- [x] 1.1 `ModuleSpec.routes`: endpoints of a module under `/api/<id>/`, served after the core's while the module is on; a test for on, off and a build without the module.
- [x] 1.2 The page's handles answer where a line element is: `CompareHandle.placeOf`, `CodeHandle.placeOf`; the word at a point is shared from `web/usages.ts`; `WebModule.install`.
- [x] 1.3 The reader of the CLI's s-expressions: nodes, fields, ranges as byte offsets, ERROR, MISSING and UNEXPECTED; on recorded output, non-ASCII included.
- [x] 1.4 The engine: find the tool (`STET_TREE_SITTER`, PATH, the native binary behind npm's wrapper), its version and whether it loads a grammar; find the grammars (`STET_GRAMMARS`, the known directories, again after each failure); parse in a child process with a private temporary file, the CLI's timeout and the server's kill; the cache.
- [x] 1.5 The language table: extensions, grammar, definitions at the level of the module or of a class, imports and how a specifier becomes a path, for TypeScript, TSX, JavaScript, Python and Kotlin; the extensions stet knows without rules, for the hints.

## 2. The lookup

- [x] 2.1 The three steps in the tree of a version, stopping at the first that answers; the choice list and its limits.
- [x] 2.2 The reasons and their hints, one text for the page, the CLI and the API.
- [x] 2.3 The endpoints `GET /api/nav/defs` and `GET /api/nav/status`, with the input checked as the core's endpoints check theirs.

## 3. The page

- [x] 3.1 `gd` in the diff and in a thread's code: the selected name, else the names of the cursor line; one definition is a jump, several a choice.
- [x] 3.2 Ctrl/Cmd+click on a name in the diff, a thread's code and a preview.
- [x] 3.3 The definition in the preview as a jump; the toast and the dialog of a lookup that cannot work.

## 4. The CLI

- [x] 4.1 `stet nav status`.
- [x] 4.2 `stet nav def <path>:<line> [--name <name>] [--at <ref>]`.
- [x] 4.3 The help's environment list names `STET_TREE_SITTER` and `STET_GRAMMARS`.

## 5. Tests

- [x] 5.1 Recorded output of the real CLI for the five languages and for a file with syntax errors, under `modules/nav/fixtures/`.
- [x] 5.2 A stand-in for the CLI, written per test into a private directory, answering in the same format: discovery, the child process, the time limit, the cache, a grammar that does not load.
- [x] 5.3 The three steps, the limits and every reason, on a fixture repository.
- [x] 5.4 The endpoints through a running server, with the module on and off.
- [x] 5.5 The page in happy-dom: `gd`, the click, the preview, the choice, the dialog; nothing while the module is off.
- [x] 5.6 One test with the real CLI and the nvim grammars, skipped where there are none.

## 6. Documentation and handover

- [x] 6.1 README: the environment variables beside `STET_EDITOR`, the module, the two commands, the key.
- [x] 6.2 docs/ui.md: the key and a section.
- [x] 6.3 SECURITY.md: what the server runs for this, and where it comes from.
- [x] 6.4 openspec/README.md links the change.
- [x] 6.5 Typecheck, tests and `bun run check` pass; the real thing tried on this machine with the CLI and the nvim grammars.
  - Along the way `@happy-dom/global-registrator` went to 21.0.4: the test DOM library had four advisories, and `bun audit` is a step of the check.
  - `bun run ui-check` stops at one drag of the `images` module on this machine's Firefox (snap), the same way on the unchanged `HEAD`; with that one step left out the other 219 checks pass.
- [x] 6.6 Review the experiment before archiving this change.
  - Reviewed by the owner of the repository on the test bed of the third round: the sequence of the report goes as decided, and delivery was asked for.

## 7. Names shown ready, and `gu` (the second round)

- [x] 7.1 The word at a point of the screen as a range, without selecting it: shared from `web/usages.ts` with the double-click.
- [x] 7.2 What a line has, asked once per line after a pause and kept for the page; a lookup that cannot run marks nothing and says nothing.
- [x] 7.3 The marks: under the pointer, on a clicked name, on the line of the cursor; the note beside the word that says where the definition is.
- [x] 7.4 `gd` follows the clicked name; `gu` finds the usages of the selected, the clicked, or the cursor line's name.
  - Found on the test bed, in a diff of two columns, and fixed: a click asks about its line, and the frame after the click (the cursor moved by the click) used to end the click before its answer came; and the page puts the cursor of a click on the old side's row on the new side's row of the same block, so the cursor's line is compared with the clicked one by file and line, not by element. A page test covers both, with an answer slower than the frame; each of the two fixes put back alone turns it red.
- [x] 7.5 Tests in happy-dom: the word at a point, one request per line, the state of the marks, what `gd` and `gu` ask about.
- [x] 7.6 The check in a real Firefox as an opt-in script of the module.
  - `bun modules/nav/browser-check.ts` makes its own small repository, serves it and drives a headless Firefox: 38 checks, among them the earlier ones (`gd`, the click, the choice, the local, Ruby, a thread's code) and a click on the old side's row of a diff of two columns. It is not a step of `bun run check`: it needs Firefox, the tree-sitter CLI and its TypeScript grammar, and says so and exits 2 where they are missing.
  - The screenshots and Firefox's profile go to `perf-out/nav` of the repository, or to `~/stet-nav-check` where Firefox is the snap's and the repository is under a hidden path (a snap reads no hidden directory and not the system's temporary one); `STET_NAV_CHECK_OUT` names another.
  - Found on the way, in the page and not in the module: on the page of a thread the first click on a line of its code does not put the cursor there; `j` does.
- [x] 7.7 docs/ui.md and README: the marks and `gu`.

## 8. The pointer and a click disagree (the third round, from the reader's report)

- [x] 8.1 The order of `gd` and `gu`: the selected name, the one under the pointer, the one last clicked, the names of the cursor line. A key pressed before the lookup of the name under the pointer answered waits for that answer.
- [x] 8.2 One strong mark, on the one name the keys act on; under the pointer the name last clicked steps back to dots, and is the one again once the pointer left. The light mark of the pointer is gone.
- [x] 8.3 A jump consumes the click; `gu` and a choice closed without a jump do not.
- [x] 8.4 With nothing marked strongly and one name to follow on the line of the cursor, that name is underlined solid, without a tint.
- [x] 8.5 Tests in happy-dom: the sequence of the report, the wait for an answer on its way, the jump that consumes the click, the single name of a line. Each of the five decisions undone alone turns a test red.
- [x] 8.6 The Firefox check: the marks under their new names, and the sequence of the report as a step of its own (38 checks).
- [x] 8.7 The spec, the design, docs/ui.md and README say the new order.
- [x] 8.8 Found on the reader's own test bed, with the sequence of the report replayed there in Firefox, and fixed: in a diff of two columns the line of the cursor is drawn on both sides, and a name clicked on the old side's row was underlined with dots on the new side's row of that line, beside its own strong mark; and the browser tells of a move under a pointer that stayed once a click has redrawn the line, so the name just clicked was both the one marked strongly and underlined with dots. A name is now the same one for the marks by its word, its file and its line, on either side, and is underlined once where it is.
  - A page test for each, and a step of the Firefox check that looks at the whole picture after a click; each of the three undone alone turns a test red.

## 9. Before the pull request

- [x] 9.1 On the final tree, the commands of CI: `bun install --frozen-lockfile` changes nothing, and `bun test --isolate` passes (769 tests, one skipped where `STET_NAV_REAL` is not set).
- [x] 9.2 The strict validation of [openspec/README.md](../../../README.md) passes: the one requirement that was longer than 500 characters is four now, each with its scenarios.
- [x] 9.3 `bun run ui-check` with the module off: the 117 checks up to the drag on a zoomed image pass, the double-clicks among them; the script stops there as it does on `main` without this change (the snap Firefox of this machine), as the message of #3 records.
- [x] 9.4 The first run of CI, on the pull request, failed in four tests of the module: one expected the grammars of the home directory of this machine to be there, and three compared the tool's path with the temporary directory's, which is a link on macOS (`/var` to `/private/var`). Both are reproduced here, with an empty home and with a linked temporary directory, and the tests pass there now, with no tool on the `PATH` as well.

## Workflow follow-up

- Archive the change after the project's review requirements are satisfied: its pull request is merged and `main` is pulled ([docs/delivery.md](../../../../docs/delivery.md)).
- Verify the archived result: the two capabilities are under `openspec/specs/`, and the strict validation passes.
