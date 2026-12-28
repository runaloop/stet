# Web UI

The reference for the pages, panels and keys. For a tour with screenshots, see the [guide](guide/README.md).

## Changes page

The **Changes** page says in plain words which code it shows ("Changes after v3, not saved as a version
yet", "What changed in v3", "Since you last looked"). A strip of versions `base · v1 · v2 · now` marks the
range: **from** and **to** under a step set that end of the diff exactly (the code of the "from" step is the
old side, of the "to" step the new side), a click on a step shows only what changed in it, and a drag
across steps picks both ends. A version's card counts the files it changed against the one before (`25 files vs v14`;
`now`: `1 file vs v15`); the diff from a version leaves those out, so its card offers **what changed in vN**. Presets
sit next to it. "✓ Done up to vN" (or marking the last file viewed)
remembers your pass per review, and next time `v` opens "since I last looked"
([guide](guide/README.md#viewed-files-and-your-last-pass)). The header says what "now" is: `now = v3`, or `now: 30 files after v3` when the agent changed code without a new version. A long
branch stays usable: the strip folds the versions far from the range (`v1…v38`), the header shows the last
six, and `Space f v` lists every version newest first, grouped by the review it answers, with search by
number or label ([guide](guide/README.md#many-versions)).

## Git state and fresh data

The header also says where the branch is in git (`pushed`, `↑2 not pushed`, `not pushed` when no remote has it)
and how many files are staged, not staged and new; in a review of the index, how many are not in the review
because they are not staged. A click (or `Space g s`) lists them, and each file in the Files tab and on its
header is marked (`not staged`, `partly staged`, `new`, `↑` for commits not pushed). The page keeps itself
current: replies and versions arrive as they happen, read marks, viewed files, your last pass and settings
changed in another page or by the CLI show within a second, and the server looks at the worktree every few seconds.
A new version from the agent shows a banner over the page until you open a range that shows it (a click on
the banner, `Space r v`, or any other way). When the agent changed code without a new version, **↻ N files changed** appears next to "now"; nothing
redraws under you until `R`. If the server stops, the header says **offline · retrying**, and a restarted
server takes the same port, so the tab picks it up again ([guide](guide/README.md#git-state-and-fresh-data)). When
the server that comes back is of another stet build (after an upgrade), the page reloads itself.

## Commits

Commits work too. **commits…** next to the presets (or `Space g c`) lists the branch's commits, newest first,
with "now" on top and a line where the branch leaves `main`: a click on a message shows that commit alone,
**first** and **last** pick the oldest and the newest commit to show (both included, as on GitHub; the strip
above then shows the two code states the diff runs between), and a field
takes any range such as `main..HEAD`. To keep commits as versions with thread timelines across them, make
each one a version: `stet version create --at <commit>`. Screenshots:
[guide](guide/README.md#compare-commits).

## Images

Images (png, jpg, gif, webp, bmp, ico, avif, svg) show as pictures, not as "binary file": an added or deleted one as
it is, a changed one side by side, with a swipe divider, one over the other (onion skin), or as the pixels that
differ, with the size and bytes before and after. Icons are enlarged without blur. An SVG has a button on its header to
switch between the picture and its code. A drag on an image frames an
area, and the thread is on that area the way other threads are on lines: drafts, submit, replies, a timeline
that shows the area at every version (`changed` when the image changed, `outdated` when it is gone). The agent
gets the image with the area framed and the area at full size as PNG files (`stet thread show`)
([guide](guide/README.md#images)).

A picture first fits its place (at most 70% of the window's height). **fit**, **100%**, **−** and **+** on its
header zoom it (from 10% to 3200%), and so do `Ctrl` + the wheel (around the mouse) and the keys `+` (or `=`), `-`
and `0` (fit again), which act on the picture under the mouse, or on the one that takes the most of the screen.
A zoomed picture scrolls inside its frame: the wheel, or a drag with the middle button (a plain drag where it
does not draw a frame: onion skin, difference, the thread page). A frame is drawn and kept in the picture's own
pixels, so zoom and scroll do not move it. Old and new side by side zoom and scroll together; in swipe, onion
skin and difference the zoom stays when you switch. On a thread's page, the whole image zooms the same way, and
so does a picture opened from a search.

## Markdown

A Markdown file shows rendered. Like its code, it shows what changed with the text around it (the blocks the code's
hunks touch) and folds the rest into bars: whole blocks, and in a long list or table the items or rows, with the
table's header again below a bar. A bar counts the lines it folds, the blank ones around its blocks too, so it says
what the code's bar over the same lines says. **show above** and **show below** on a bar open about 20 more lines of it, in whole
blocks, from its top or its bottom, and **show all N** opens all of it. The bars of the code open lines the same way,
and the two views share what is open: lines opened in one show in the other. **full file** on the file's header shows
the whole file, rendered and as code, while the page is open; like the switch below, the old view fades out over the
new one, and so it does when a jump (a search match only the source has, a thread's lines) shows the file as code.

The button on its header (**‹/› code** / **¶ rendered**) switches that file to its code and back while the page is
open, and keeps the first text you see where it is on the screen: the topmost block becomes its line at the point you
scrolled to (halfway through a ten-line paragraph: its fifth line), and the topmost line becomes the block that holds
it, placed so that the line's share of the block stays where the line was. Text the code had folded opens there, with
a screen of lines around it, and stays open when you switch again. The old view fades out over the new one in a fifth
of a second (at once with reduced motion), and keys, clicks and the wheel act on the new one right away. The cursor
goes there too when it was on screen; otherwise it keeps its place in the file. `stet config set compare.markdown
code` makes code the default.

In split view the old and the new version stand side by side, block facing block: unchanged blocks are level, and
inside a changed list or table the items and rows face each other too (nested items as well), with an empty slot
facing an item or a row that was added or removed. The words that changed are marked in the text, struck through on
the old side and green on the new one; a picture or a link whose address changed is framed or underlined, with the
old address on hover. A block of which more than 60% of the words changed is marked as a whole instead. Blocks that
one change rewrote together are paired by how alike they are; when nothing is alike they stay one group. In both
views an item of an ordered list whose number alone changed, as the items after a removed one, is not marked: the list
numbers its items by their place anyway. The first item's number is where the list starts: when that changed, the
number is marked like a changed word, red on the old side and green on the new one, with the old one on hover.

In unified view it is one column. A block with a few words changed shows once, with the changes in its text (removed
text keeps its bold, code and links), and so does a list or a table, nested items too: an item or a row that was
added is green, one that was removed is struck through in red where it was (in an ordered list with its old number),
and a rewritten one shows as the removed one above the added one. When a block became another kind of block, a code
block changed, or a block was rewritten, its old version (marked "was") stands above its new one, the way unified
code shows removed lines above added ones. An added or a deleted file has one side. Pictures load from the repository at the version of their
side; pictures from the web are not loaded (their address is shown instead), raw HTML stays text, and code blocks
are highlighted.

Threads are on lines here too. A thread shows on the blocks its lines are in, with its card under the last of
them (and its lines on the card when it covers only part of a block); a thread on blank lines shows on the
block before them. A thread on a table row or a list item breaks the table or the list after its last row or item,
so the card stands right under it; the table goes on below with its header again, an ordered list from the next
number, and in split view the other side breaks at the facing row, with an empty slot as tall as the card. The box
for a new comment opens at the same place. A click on a block puts the cursor on it; **+** beside a block (or `i` on the cursor's
block, `V` with `j` / `k` for several) starts a thread on the block's lines, on its side, and **‹/›** beside it
shows those lines in the code where the block was, with the cursor on them. With text selected, **+** takes every
block the selection touches and puts the cursor on the last; in split view a selection keeps to the column it starts
in. A link to another file opens it in the preview.

Search reads the rendered text: a match is highlighted where it shows and the cursor goes to its block. A match
that only the Markdown source has (a link address, a picture's path, markup) shows that file as code, and a note
says so ([guide](guide/README.md#markdown)).

## Blame

`Space g b` on the Changes page shows where the cursor line, the selection or the rendered block under the cursor
came from, in a small box under it: per run of lines the version that brought them in their current form (`base`
when they are unchanged since the review's base, `now` when no version has them yet), the round of review that
version answered, and the threads its agent replies answered there: `v3 · round 1 · fixed #12 “title”`. A thread
anchored on the lines comes first; else one whose reply names the file `(named)`; else a fix in the same file
`(same file)`. It blames the right side of the diff at its version (or the pinned "now"); lines of the old side
blame the left one. The version opens what changed in it, on those lines; the thread opens its page. `Enter` follows
the first thread, `j` / `k` pick another link when there are several, and `Esc` or moving the cursor closes the box.
On a thread page `Space g b` blames the thread's lines in the code shown (the right side of the diff, Then or the
step). The agent gets the same from `stet blame <path>:<lines>`.

## The agent's guide to a version (experimental)

An experiment: it may change or go. With `stet version create --guide <file>` the agent explains a version as a
few steps, in the order that makes the change easiest to follow, each naming its lines (`path:a-b`, or a path alone
for the file's whole change). When the right side of the Changes page is such a version, a **Diff | Guide** switch
sits next to the title (`Space u g`). The Guide tab shows the guide's title, then each step's text (Markdown, raw HTML
shown as text; `#12` links the thread) and under it only that step's lines as a small diff of the open compare, with
three lines around them; the bars above and below show more. A click on a file's name above its lines folds them to
that line (its path, its `+` and `−`), and **show N lines** opens them again; a file of more than 80 lines (a long
new test, say) starts folded. Threads on those lines show as cards that open the thread. The Files panel marks the
file of the lines in view (or of the step `}` / `{`, a click or the cursor went to); a file picked there goes to the
first step that names it, or to the Diff when none does. **open in Diff** goes to the normal diff at exactly those
lines, highlighted, with the cursor on the first. At the end, **Not in the guide** lists the files the compare
changes that no step names. Switching to the Guide and back leaves the diff as it was: its scroll, cursor, selection
and comment box; the Guide tab keeps its own.

A step on a Markdown file shows it [rendered](#markdown) as the Changes page does (or as code, as `compare.markdown`
says), with the same **‹/› code** / **¶ rendered** switch on its file: the blocks of the step's lines, marked, and
the rest of the file folded under fold bars that open more of it. A block takes comments as on the Changes page: **+**
beside it (on every block a text selection takes), `i` on the block under the cursor, and **‹/›** shows its lines in
the step's code.

A step's lines take comments as the diff does: a click on a line, **+** beside it or a drag over the line numbers
opens the same box under the lines, for a draft (on the Drafts page, and a card under the lines once saved) or a
thread sent at once. The keys work as in a thread's code: a click into the lines, `V` (select from the cursor, which
starts on the first line of the step in view) or `i` / `a` / `c` / `gcc` give the lines the focus and the guide a
blue frame; then `j` / `k`, `gg` / `G`, `Ctrl+d` / `Ctrl+u`, `]c` / `[c`, `]h` / `[h`, `zz`, `V` with `o`, `i` / `a`
/ `c` / `gc` / `gcc`, `Space g Y` and counts act on them, across the steps, while `}` / `{` (which take the cursor to
the step), `za` and `Enter` stay the guide's. `Esc` closes the selection and the box, then leaves the lines; the next
`Esc` goes back to the Diff.

In the Guide tab: `}` / `{` next / previous step, `Enter` opens the step's first lines in the Diff, `j` / `k` and
`Ctrl+d` / `Ctrl+u` scroll, `za` folds or opens the file in view (`zo` / `zc`; `zR` / `zM` all of them), `V` / `i`
into the lines, `Esc` or `Space u g` back to the Diff. The agent reads it back with `stet guide [N]`.

When the agent writes one: by default (`agent.guide` `on`) for the first version of a task and for a round that
changed more than the threads asked; with guides off, only when you ask. The switch **Guides in this repository: on |
off** on the Drafts page sets it for every review of the repository (`stet config set agent.guide off` does the same;
another open page shows the change within a second). To ask, tick **ask
the agent for a guide to the next version** under the Drafts page's buttons (or `stet review submit --guide`): it
goes with that review only, and the agent writes the guide whatever the size of the version. A version that
brings a guide you asked for opens on the Guide tab the first time it is on the right; after that the tab stays as
you left it.

## Go to the definition (experimental)

By default (`modules.nav auto`), the server enables navigation when tree-sitter can parse a sample with at least
one supported grammar. Reload the page after installing the first grammar. Use `stet config set modules.nav off`
to skip detection or `stet config set modules.nav on` to keep the keys available even with no working grammar.
Return to automatic detection with `stet config set modules.nav auto`.

A name in code can be followed to where it is declared: `gd` on the Changes
page and in the code of a thread's page, for the selected name, else the name under the pointer, else the name last
clicked, else the names of the cursor line (several that are declared somewhere: a choice lists them, each with its place and how it was found);
`Ctrl+click` (`Cmd+click` on a Mac) on a name wherever code is shown: the diff, a thread's code, a preview, so that
one definition leads to the next. The definition opens in a preview, as a jump: `Esc` closes the preview and `Ctrl+O`
goes back a step at a time.

Which name `gd` and `gu` act on is shown before a key is pressed, by one strong mark, a tint with a solid underline:
the name under the pointer while the pointer rests on one that has a definition, else the name last clicked. A plain
click on a name keeps it as that name while the pointer is on no other, so that a line with several names needs no
choice; the mark goes with another click, a move of the cursor by the keys, `Esc`, a jump or another page. In a
preview, which has no cursor of its own, that is how a name is picked for the keys. While the pointer rests on another
name that has a definition, the clicked one steps back to a dotted underline, and it is the strong one again once the
pointer has left. A name under the pointer is marked the same moment the lookup has a definition for it, and after a
moment a note beside it says where the definition is and what the keys do. On the line of the cursor every name that
`gd` can follow has a dotted underline, save the one marked strongly; when no name is marked strongly and the line has
exactly one name to follow, that one has a solid underline instead: that is where `gd` goes. A local, a parameter and a
name that nothing declares are not marked. What a line has is asked of the server once for the page; when the lookup
cannot run nothing is marked and nothing is said, until `gd` or `Ctrl+click` is asked for the reason.

`gu` finds where a name is used, by the search a double-click starts (the whole word in all files, `n` and `N`
between the matches), for the same choice of a name: the selected one, else the one under the pointer, else the one
last clicked, else the names of the cursor line that have a definition. One is searched for at once; several are a choice. So from a definition open
in a preview: click its name and press `gu`.

The declaration is looked for by syntax, with the tree-sitter CLI of the machine and its grammars, in the
version the line belongs to (the old side at "from", the new side at "to"): in the file itself, then in the
files it imports, then in the whole tree. The first step that has an answer is the only one asked, and there is no
type inference: a name is a name, so a constant and a method of the same name are both answers. On the line that
declares the name there is nowhere to go, and neither from a line that uses a local or a parameter of its own
function: that name is the function's, whatever else is called the same. TypeScript, TSX, JavaScript, Python and
Kotlin are read; a file of another language says so.

When the lookup cannot run (no tree-sitter, one older than 0.26, no grammar for the language), a note says why and
a dialog stays open with the commands that fix it, the same ones `stet nav status` prints: both ways of adding a
grammar, `:TSInstall <language>` in Neovim or `tree-sitter build -o ~/.local/share/stet/grammars/<language>.so`
with the CLI. A grammar added while the server runs is used by the next `gd`. The tool and the grammars come from
the server's environment (`STET_TREE_SITTER`, `STET_GRAMMARS`) and from Neovim's, Helix's and stet's own directories,
never from the repository. `stet nav def <path>:<line> [--name <name>] [--at <ref>]` is the same lookup from the
terminal.

## Keys

Vim-style, modelled on [LazyVim](https://www.lazyvim.org). `?` shows every key with a filter box; `Space s k`
searches the keys like LazyVim's keymaps picker and runs the one you pick; `Space` is the leader and shows
what can follow it. Counts work (`5j`), and so do non-Latin keyboard layouts (keys are matched by their
physical position). The file finder also finds an English path typed on a Russian keyboard layout, in the
terminal as on the page (`сфсрюле` finds `Cache.kt`); the paths that match as typed come first. A tour with
screenshots: [guide](guide/README.md#navigation).

When the view changes in one jump (another page or thread and back, the Guide tab and the Diff, **open in Diff** and
`Enter` on a step, another range of versions, `]b`, `]t`, `gt`, `}` / `{` in the Guide tab, a link to lines, a click in
Files, a search match, `Ctrl+O`), the old view fades out over the new one once that one is in place, as the rendered /
code switch of a Markdown file does: in a fifth of a second, at once with reduced motion, and keys, clicks and the wheel
act on the new view right away.

On the Changes page a cursor moves over the diff. A click on a line puts it there, and so does a comment started
with the mouse (a drag over the line numbers, **+**): on the last line picked, so the keys go on from the comment.
After the wheel or the scrollbar took the cursor off screen, a move starts from what is on screen, as Vim drags the
cursor along: `j`, `Ctrl+d`, `]c`, `]h`, `]b` from the first line on screen, `k`, `Ctrl+u`, `[c`, `[h`, `[b` from the
last one (in a thread's code and the Guide tab's lines too, while they have the focus). In a rendered Markdown file it moves over the blocks instead of the hidden lines (an unchanged block once, a
changed one on its old side, then its new side), and `Ctrl+d` / `Ctrl+u` move it by half a screen of blocks; a
picture (an image, an SVG shown as a picture) is one stop:

| Key | Action |
|---|---|
| `j` / `k`, `gg` / `G`, `Ctrl+d` / `Ctrl+u` | cursor by line, to the ends, by half a page |
| `]c` / `[c`, `]h` / `[h` | next / previous change, hunk |
| `]b` / `[b` or `L` / `H` | next / previous file |
| `]t` / `[t` · `Enter` | next / previous thread on the diff · open the thread under the cursor |
| `gt` | back to the thread in focus (the last one opened or stepped to), marked ([thread page](#thread-page)) |
| `]u` / `[u` · `n` / `N` | next / previous unread thread · next / previous search match (unread when there is no search) |
| `V` then `j` / `k`, `o` | select lines, jump to the other end of the selection |
| `i` · `a` · `c` · `gcc` | comment on the cursor line or the selection |
| `Space g Y` | copy a link to the cursor line or the selection ([links](#links)) |
| `Space g b` | where the cursor line or the selection came from: version, round, the threads it answered ([blame](#blame)) |
| `zo` / `zc` / `za`, `zR` / `zM` | open / close the file under the cursor, all files |
| `/` · `Space /` | search the diff · search all files of the version |
| `*` · `Space s w` · double-click | find where the selected word (or the double-clicked name) is used, in all files |
| `gd` · `Ctrl+click` on a name | go to the definition of a name: the selected one, the one under the pointer, the one last clicked, or one of the cursor line's, with `modules.nav` on ([definition](#go-to-the-definition-experimental)) |
| `gu` | find where a name is used, in all files: the selected one, the one under the pointer, the one last clicked, or one of the cursor line's, with `modules.nav` on ([definition](#go-to-the-definition-experimental)) |
| `]v` / `[v`, `}` / `{` | move "to", move "from" one version |
| `Space Space` | find a file of the diff (fuzzy) |
| `Space f v` | find a version by number or label: `Enter` what changed in it, `Shift+Enter` / `Ctrl+Enter` make it from / to |
| `Space s k` | search the keys by what they do, `Enter` runs the key |
| `Space e` · `Space st` · `Space n` | Files tab · Threads tab · threads with news |
| `Space uw` · `Space ud` · `Space ur` · `Space ut` | wrap · split/unified · resolved threads · folded tests |
| `Space ul` · `Space uL` | side panel left / right of the diff · the page's column order and widths back to the defaults |
| `Space ug` | the agent's guide to the version on the right, or back to the diff ([experimental](#the-agents-guide-to-a-version-experimental)) |
| `Space rd` · `Space rs` · `Space rv` · `Space rr` | drafts · submit or approve · changes since you last looked · re-read "now" |
| `+` / `=`, `-`, `0` | zoom the picture under the mouse (or the one in sight) in, out, back to fit ([images](#images)) |
| `Esc` | close the preview, the selection, then the comment box |

**+** beside a line comments on that line, or, with text selected in the file, on every line the selection touches.
A selection over removed and added lines, or into another file, has no one range: **+** then keeps to its own line
and a notice says so. The same goes for a thread's code, the Guide tab's lines and rendered Markdown (by blocks).

In a thread: `j` / `k` next / previous thread, `n` / `N` unread, `[` / `]` timeline step, `t` diff / then /
at step, `p` diff base, `gt` back to the thread's lines in the code, marked, `r` reply, `x` / `X` resolve / reopen,
`Space r x` [resolve with a message](#thread-page), `e` editor, `Space g b` blame the thread's lines in the code
shown, `/` search all files at the step shown, `+` / `-` / `0` zoom the whole image, `*` find the selected word,
`Space u l` the conversation left / right of the code, `Space Space` / `Space f f` find a file of the branch's diff
(it opens on the Changes page, in the diff you came from when that has it), `Esc` close the preview, then back to the
changes.
The thread's code has the Changes page's cursor, but `j`, `k` and the rest act on it only while the code has the
focus, so they keep stepping through threads and messages otherwise. A click on a line or a rendered block (or a
comment started with the mouse) gives the code the focus; so do `V` (select lines from the cursor, which starts on the
thread's first line) and `i` / `a` / `c` / `gcc` (comment on the cursor line). The code column then has a blue frame,
and the Changes page's keys work in it: `j` / `k`, `gg` / `G`, `Ctrl+d` / `Ctrl+u`, `]c` / `[c`, `]h` / `[h`, `zz`, `V`
with `j` / `k` and `o`, `i` / `a` / `c` / `gc` / `gcc`, `Space g Y`, and counts (`3j`). The thread's other keys keep
working there (`x`, `r`, `[` / `]`, `t`, `n`, …; `[` and `]` wait a moment for a `c` or an `h`). `Esc` closes the
preview, the selection, then the comment box, and then leaves the code; a click outside the framed box (its tabs and
scope buttons do not count) or `r` into the reply box leaves it too. The cursor stays where it was for the next time.
In its messages: `}` / `{` next / previous message, `gg` / `G` first / last, `Ctrl+d` / `Ctrl+u` half a
page, `za` fold or unfold the message under the cursor (`zR` / `zM` all of them), and `r` replies to the
message under the cursor once you moved it there (with these keys or a click), otherwise to the thread.
Everywhere: `v` changes since you last looked (on the Changes page `v` selects lines like `V`, so `Space r v` there), `s` drafts, `S` drafts then submit (or approve), `w` wrap, `R` re-read
"now", `Space g s` git state (pushed, staged, not staged, new), `Ctrl+O` / `Ctrl+I` jump back / forward (pages, search hits, file jumps). Only text fields take
keys: after a click on a checkbox, a select or a button the keys keep working.

In a comment box, `Ctrl+Enter` or `Ctrl+S` adds to your review (draft), `Ctrl+Shift+Enter` sends at once,
and `Esc` or `jj` leaves the box without losing the text.

## Side panel

The side panel has three tabs on the Changes page and on a thread:

- **Threads**: the thread tree with filters.
- **Files**: every file of the diff with `+`/`−` counts and thread counts. The file under the cursor (or,
  without a cursor, the one you are scrolled to) is highlighted. Tick "viewed" (here or in the file
  header) to collapse a file until it changes again. The tick is on the change you saw, the file's text
  before and after: it holds in any range that shows that change or changes ticked one after another, and
  a deletion or a revert to a text you viewed shows as new. The count above the list is of the files the
  diff shows; test and lock files it folds away are counted as `hidden`, and ticking the last shown file
  remembers your pass. The marks are kept in the review database
  ([guide](guide/README.md#viewed-files-and-your-last-pass)).
  On a thread page a click shows the file over the thread's code.
- **Search**: "in the diff" searches every line of the diff (added, removed, context), also in files the
  page has not drawn yet; "in all files" runs `git grep` on the version, changed files or not, and opens
  a match outside the diff in a preview where you can comment too. Matches next to each other merge
  into one block with a line of context. Capital letters make it case-sensitive, `.*` switches to a
  regular expression.
  On a thread page Search looks through every file at the step shown next to the thread; a hit opens
  over the thread's code while the conversation and the reply box stay on screen, and ❝ quotes the line
  into your reply.
  Double-clicking a name in code finds its uses, on the Changes page, in a preview, in a thread's code and
  in `code` in a reply; the whole name, even when a wrapped line breaks it in two.

The Changes page opens on the tab you last picked, except that a review with no open thread and no drafts
opens on Files instead of an empty Threads tab, on load and when you switch reviews in the header.
Picking a thread from the Threads tree keeps Threads visible on the thread page, even if that page
previously showed Files or Search.

## Thread page

The thread's code labels both sides with their version: the original commented code and the selected
version. When all originally commented lines were replaced, a sticky card above the conversation explicitly says
the commented code is no longer present in the selected revision. **View current code** opens the
latest code; **See removal: v2 → v3** opens the last surviving version against the first replacement,
when that boundary can be verified. The notice persists in every code view. The thread marker stays
on the earlier side of the diff; a single-version replacement does not acquire the original marker.
When only some original lines changed, the card reports the affected count: one changed line out of
ten does not mean the whole fragment is gone. Restored lines are counted against the original version.
The card follows the replies as they scroll; message links and keyboard navigation leave room below it.

When the file or commented lines were deleted, the same notice links to the deletion transition. The
selected version has an empty state, and earlier code sits in a separate **History** frame with its
own version and line numbers. Deleted lines have a red mark and minus sign. **At step** shows only
the selected snapshot: the actual file when its thread location is lost, or an explicit empty state
when the file is absent. The empty state lists current files in the same folder, which open at that
same snapshot. It never substitutes historical source. **Then** shows the original source while
retaining the deletion notice; **Diff** keeps the earlier source available for comparison.

A lost, ambiguous or rewritten anchor says **Cannot locate** and **Deletion is not confirmed** instead.
Its historical source is not marked as a confirmed deletion. None of these code states resolves the
discussion: an open thread remains open until the reviewer resolves it.

The compare highlights every line of each thread, the thread in focus stronger. Pointing at a thread's card puts that
thread in the spotlight: its lines (or rendered blocks) take a pink frame and fill with its number, `#12`, over the line
number of its first line (at the top right of its first block in rendered Markdown), its card turns pink, and the other
threads in the file, lines and cards, are dimmed. Several threads on the same lines stay apart this way. Going back to
a thread does the same for four seconds, with a short flash first (none with reduced motion): `gt` or **↩ to the code**
on a thread page, `]t` / `[t`, `gt` and coming back from a thread page on the Changes page.

A thread page shows the code around the thread the same way in Diff, Then and At step: the commented
lines with a few lines around them, the ⋯ bars expand more, and "whole file" / "all changes in this
file" switch the scope; a line above the code says what is shown. Comments start there as on the Changes
page, in the code and in rendered Markdown alike: a click on a line or a block puts the cursor on it, `+`
beside it, a drag over the line numbers or the keys below open the same box under the lines. It starts a new
thread on them (on the version shown, the old side's lines on the old version), and offers **❝ Quote in
reply** (the lines with their path and numbers go into this thread's reply box), **Copy link** (the Changes
page of the versions shown, at those lines) and, on an older version, [restore](#restore-as-in-vn) in this
thread. A Markdown file shows rendered here too (by `compare.markdown`), with the same
**‹/› code** / **¶ rendered** button, which stays as you pick steps in the timeline: the blocks the code shows for
the scope picked ("around the thread", "all changes in this file", "whole file"), the rest folded into the same bars as
on the Changes page, shared with the thread's code; the thread's blocks marked; and two versions old beside new (or
one column in unified view) with the changed words marked. A strip under the header says whose turn it is ("the agent asked
you a question", "the agent says it fixed this", with a warning when the commented lines did not change),
or that the thread is resolved, by whom and when; `#12` or "thread 12" in a message links to that thread
with a preview on hover. A file a message names (`src/app/Foo.kt:14-15`, `Foo.kt:14:3`, `Foo.kt#L14-L15`,
`Foo.kt line 14`, or a path alone, in text or in code) links too once it names a file of the review: the branch's diff
first, then the repository's files. Its card gives the path and the lines; a click opens the file in the preview over
the thread's code, as the code was when the message was written, its lines marked, with a button to the same lines in
the latest version. `Esc`, `Ctrl+O` or the browser's Back close it, and Forward opens it again. A file the branch
deletes links as well: it opens as it last was (the message's code when that has it, else the newest version that
does, else the base), marked "the branch deletes this file". A name that several files have opens the file finder with
the name typed in. A card that has no room under its link opens above it. The agent's and your messages have their
own colours.

Each message has **Copy link** in its header. The link includes the review, thread and message, opens
with that message unfolded, scrolls to it and highlights it. The timestamp is also a link to the message
and can be opened in a new tab. A missing message leaves the thread open with an explanatory notice.

**Resolve with message** next to **Resolve** (or `Space r x`) closes a thread with your last word to the agent, for
when it only has to go ahead ("yes, do it as you wrote in docs/x.md"). The box under the conversation saves the message
as a draft: the thread stays open, the strip and the Drafts page say the message resolves it, and it goes out when you
submit the review, with Request changes or with an approval. Then the thread is resolved (`go`), the message marked
**✓ resolved with this**, and it does not wait for you again: the agent gets it as an instruction to act on, without
asking. If it hits a problem anyway, its `question` (or `disagree`) reopens the thread for you. A second message
replaces the first; discarding the draft leaves the thread open.

On a wide screen the thread page is three columns: threads | code | messages, each scrolling on its own.
Drag the border next to the side panel or the messages (double-click resets it); widths are kept per page.
The ⇄ button at the top of the border between code and messages (or `Space u l`) puts the conversation left of the
code, next to the threads: threads | messages | code. On the Changes page the same button on the side panel's border
puts the panel right of the diff. Each page remembers its order in the browser, a column keeps its width wherever it
sits, and `Space u L` puts the page's columns back in their default order and widths. A narrower window lays the
columns out as before, whatever the order.

The thread's card heads its messages (`#12 Cache.kt:40–43`). Pointing at it marks the thread's lines in the code, and
when you scrolled the code so far that none of them is on screen, it shows **↩ to the code**: like `gt`, it scrolls
the code back to them, puts the cursor on the first one and marks them (a scope that leaves them out, "all changes in
this file", goes back to "around the thread" first).

A thread opens at the first message you have not read, under a "new" line, or at the last message with
the reply box when nothing is new; the header of the messages counts them ("7 messages · 2 new", a click
goes to the first new one). Long messages you have already read fold to a few lines
([screenshots](guide/README.md#long-conversations)).

In web comments and replies, a fenced `mermaid` block displays a diagram. Click the diagram to zoom in or fit it to the conversation again.

## Restore as in vN

To get old code back exactly, select the lines where an older version shows them and press **↺ Restore as in v2**
(or **as in base**). It saves a draft that asks the agent to put back exactly that text; stet never writes the
working tree itself. The draft goes with your review like any comment, and you can edit or discard it on the
Drafts page or in its thread.

- On the Changes page the button sits next to **Copy link** on the comment box of lines selected on the old side,
  when that side is a version or the base (not a commit picked from the list). The draft starts a thread on the lines
  of the new side that now stand where the old ones were (on the old lines when the file is gone there), and takes
  what you typed in the box as its words.
- On a thread page, Then and At step on an older version show the button above the code: it asks, in that thread, for
  the thread's lines as they were then. Lines picked on an older version (the old side of Diff, or Then) offer it
  in their comment box, next to **Quote in reply**, with what you typed in the box.

A comment with a restore request shows the old text as a small code block labelled "Restore as in v2 · lines 40–44",
in the thread and on the Drafts page. The agent gets it as `restore: { path, range, version, text }` on the comment
in `stet thread show --json`.

## Drafts and approval

The **Drafts** page lists your unsent comments, a box for a summary of the whole review, and two actions.
**Request changes** sends the drafts to the agent in one go, like a GitLab review; the agent answers each
thread and hands over the next version. **Approve** says the latest version is done, and needs no drafts.
With drafts it asks whether they go along as nits (the agent fixes them without a new round) or as a
request for changes; with other threads still open, whether to leave them open or resolve them all first
(`j` / `k` and `Enter` pick, `Esc` cancels). A message that resolves its thread ([Resolve with
message](#thread-page)) is marked **✓ resolves the thread** and goes with either. `S` on the page does what its key
mark shows: it requests changes when there are drafts and approves when there are none. Under the buttons, **ask the agent for a guide to the next
version** goes with Request changes, and **Guides in this repository: on | off** turns the agent's guides on or off
for the repository; the box still asks for one when they are off ([the agent's guide](#the-agents-guide-to-a-version-experimental)).

After an approval the header says **approved at v3**, and **approved at v3 · changed after** once a newer
version exists or the working tree differs from v3 (a click shows what changed since). The agent sees the
verdict in `stet status`. Approving does not close the review; `stet review close` does. The Round page and
`Space f v` group versions by the review they answer, with its verdict ("changes requested", "approved").
From the terminal: `stet review submit --approve` (with other threads open, `--force` leaves them open and
`--resolve-all` resolves them).

Code approval does not grant publication permission. When the author prepares a publication plan, a
separate **Publication · Local checks** card appears on Round and Drafts. Its action starts unchecked;
the reviewer sees the exact commit message and attribution before **Approve vN and authorize commit**.
The card also offers pause, resume and revocation. It currently authorizes one local commit; push, MR,
merge and Protected approval are unavailable. See [Local publication checks](publication.md).

## Links

Every thread, version, file and search hit is a real link: a middle click or `Ctrl+click` opens it in a
new tab, and the link carries the file and line (and the review when there are several). A new tab of
the same browser needs no token in the link: the first visit sets an `HttpOnly`, `SameSite=Strict`
session cookie from which the page gets the token.

A link to the Changes page can name a range of lines: `#/compare/2..3?file=src/Cache.kt&line=40-55`
(`line=40` for one line, `side=old` for lines on the old side). Opening it puts the cursor on the first line
and highlights the lines; a range scrolls in from near the top, one line to the middle. The highlight stays
while the cursor is on those lines and goes once it leaves them (keys, a click on another line or block). In a
rendered Markdown file the blocks that hold the lines are highlighted, and lines the diff folds open first.
Other lines the diff does not show (another file, or one not in the diff) open in the file's preview.

To share lines, select them (a drag, `+`, or `V` and `i` on the keyboard) and press **Copy link** on the comment
box, or press `Space g Y`: in visual mode it copies the selection, otherwise the line or rendered block under
the cursor. The link is the full address with the range of versions, the review, the file, the lines and the
side, and no token: like the other links, it opens in the browser that opened the URL `stet serve` printed,
through the session cookie. In a thread's code the link names the versions it shows; lines of Then or At step (one
version) open in that file's preview.

## Folded test files

Test files that only add code (a new test file, or tests appended, with no removed line and no skip
marker such as `@Ignore`, `@Disabled`, `.skip(`) fold into one group at the end of the compare. A test
file that removes or changes lines, skips a test or is deleted stays in the list with a warning, so an
agent cannot quietly weaken a test. Lock files fold the same way. The header of the Changes page counts
both and shows the folded ones on a click ([screenshots](guide/README.md#test-files-that-only-add-code-are-folded)).

## File order

Files are ordered by kind, then by path: code; resources, build and config (JSON, YAML, TOML, properties,
XML and Android `res/`, Gradle); tests that change or remove lines; mocks outside the tests (a path with
the word mock or mocks: `__mocks__/`, `cart.mock.json`, `MockPricingApi.kt`); docs; then the folded
groups. The diff, the Files tab (a section per kind), search results, `]b` and `]t` follow this order, and
so does the thread tree ([screenshot](guide/README.md#files-are-ordered-by-kind)). This is the `kinds` preset of
`compare.order`; a module may add presets, and groups of your own work too
([settings](../README.md#configuration)).
