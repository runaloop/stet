# Guide

Where to click in the web UI, with arrows. The screenshots are taken on small demo repositories; how to retake them is in
[CONTRIBUTING.md](../../CONTRIBUTING.md#guide-screenshots). Every key and panel is listed in the
[UI reference](../ui.md). For the experimental terminal UI and CLI setup, see the
[README](../../README.md#cli).

- [Navigation](#navigation)
- [Drafts, resolve with a message, and approval](#drafts-resolve-with-a-message-and-approval)
- [Which code: from and to](#which-code-from-and-to)
- [Many versions](#many-versions)
- [The agent’s guide to a version](#the-agents-guide-to-a-version)
- [Viewed files and your last pass](#viewed-files-and-your-last-pass)
- [Images](#images)
- [Markdown](#markdown)
- [Git state and fresh data](#git-state-and-fresh-data)
- [Test files that only add code are folded](#test-files-that-only-add-code-are-folded)
- [Check the agent's claim without leaving the thread](#check-the-agents-claim-without-leaving-the-thread)
- [Where a fix came from](#where-a-fix-came-from)
- [Ask for old code back](#ask-for-old-code-back)
- [Compare commits](#compare-commits)
- [Long conversations](#long-conversations)
- [Replaced and deleted code](#replaced-and-deleted-code)
- [Files are ordered by kind](#files-are-ordered-by-kind)
- [Authorize one exact commit](#authorize-one-exact-commit)

## Navigation

Three pages (Round, Changes, Drafts) and a thread page. Everything has a key; the mouse works too, and
every thread, file and version is a real link (middle click opens a new tab). **Copy link** on the box of
selected lines, or `Space g Y`, copies a link that opens the Changes page at exactly those lines, highlighted.

![The Changes page: pages, versions, the cursor, threads and files](navigation-1.png)

![Space opens a menu of what can follow](navigation-2.png)

![The thread page: other threads, the timeline, back to the changes](navigation-3.png)

![Space s k finds a key by what it does](navigation-4.png)

On a thread page, click the code (or press `V` or `i`) to give it the keys: a blue frame marks the focus.
Then `j` / `k` move over its lines; `Esc` leaves the selection, comment box and code focus in that order.
Outside the code, the same keys move between threads and messages. `r` goes to the reply box.

The ⇄ button between code and messages (or `Space u l`) puts the conversation on the other side of the
code. Drag the borders to resize columns; `Space u L` restores their default order and widths.

## Drafts, resolve with a message, and approval

Select lines and add a comment with **Save draft** (or `Ctrl+Enter`). It is saved on disk, but the agent
cannot see it until you submit the review. **Send now** sends that one comment immediately instead.

A saved reply to an existing thread shows **reply drafted** in the thread list, header and round
summary. It is still private: the agent gets it only after you send it or submit the review.
**draft needs review** keeps **your turn** visible when a newer message or version arrived after a
reply was saved. With multiple replies, review or discard every older draft to clear that warning.
Unsaved text and drafts of new threads do not count as prepared replies.

![A saved private reply is marked in the thread list before the review is submitted](reply-drafted.png)

When the agent only needs your go-ahead, open **Resolve with message** beside **Resolve** (or
`Space r x`), write the instruction and save it. The thread stays open while the message is a draft.

![A final instruction saved through Resolve with message on the thread page](review-resolve.png)

Press `S` to open **Drafts**. Review the comments and optional summary; **Request changes** sends them
all to the agent. A message marked **✓ resolves the thread** closes its discussion when sent, and the
agent receives it as an instruction to carry out. Its later `question` or `disagree` reopens the thread.
The checkbox below the buttons can ask the agent for a guide to the next version, even when guides are off.

![Drafts distinguishes an instruction that resolves its thread from ordinary review comments](review-drafts.png)

When the version is ready, **Approve vN** records code approval. With drafts, it asks whether to send
them as nits or request another round; with other open threads, it asks whether to leave them open or
resolve them. `S` on Drafts requests changes when there are drafts and approves when there are none.
The header records **approved at vN** and says **changed after** when newer code arrives.
Approval leaves the review open and grants no publication permission.

![The Round page retains the exact approved version in its header](review-approved.png)

## Which code: from and to

The strip on the Changes page lists the code as it was at each step: `base` (where the branch started),
every version, and `now` (the working tree). The diff runs between two of them:

- **from** under a step: the old side of the diff is the code at that step;
- **to** under a step: the new side is the code at that step. If it would come before **from**, **from**
  moves along (and the other way round);
- a click on a step itself: only what changed in it (`v2`: from `v1` to `v2`; `now`: what is not saved as
  a version yet);
- **what changed in v2** under the step the diff starts at: the same as a click on it. A step counts the files it
  changed against the step before (`3 files vs v1`), and a diff from that step does not show them;
- a drag from one step to another sets both ends;
- keys: `]v` / `[v` move **to**, `}` / `{` move **from**.

The same pair is in the address, `#/compare/<from>..<to>`, and in `stet versions diff <from> <to>`. The
commit list uses **first** / **last** instead: the oldest and the newest commit to show, both included.

![from, to and a click on a version](versions-1.png)

## Many versions

An agent hands over a version for every small step, and after a few rounds there are dozens. The newest
ones matter most, so nothing old is allowed to push them away:

- on the strip, the versions far from the range fold into one step (`v1…v38`). The range stays whole with
  a version on each side, so the keys still step on, and the newest three and `now` are always in view.
  A click on a folded step shows its versions; **find…** under it lists every version;
- **Space f v** (or the `v1…vN ▾` button in the header) lists every version, newest first, grouped by the
  review it answers. Type a number or words of the label the agent gave it: **Enter** shows what changed
  in it, **Shift+Enter** makes it **from**, **Ctrl+Enter** makes it **to**;
- a thread's timeline folds the versions where nothing happened to its code and nobody wrote;
- the Round page groups versions by review, with a link to everything the agent changed in that round;
  older rounds are folded.

![The strip folds what is far from the range](versions-many-1.png)

![Every version, by the review it answers](versions-many-2.png)

![A thread's timeline folds the quiet versions](versions-many-3.png)

![Versions by round on the Round page](versions-many-4.png)

## The agent’s guide to a version

Experimental: when a version has the agent’s guide, **Guide** next to **Diff** (or `Space u g`) shows
its explanation as numbered steps, each followed by the actual code or rendered Markdown it names.
Read the step, check its lines, and comment there as in the Diff: click **+**, or put the cursor on a line and press `i`, write the
comment and save the draft. **Not in the guide** lists changed files no step names; check those too.

![The Guide tab, steps with their actual lines, and changed files not covered by a step](agent-guide-1.png)

**open in Diff** above the lines opens that exact file and range in the full comparison, highlighted.
The draft stays on its real lines. `}` / `{` walk the steps, `za` folds their code, and `Esc` returns
to the Diff. Each tab keeps its own scroll and cursor.

![A step opened in the full Diff at its exact lines](agent-guide-2.png)

The agent supplies the guide with `stet version create --guide /path/to/guide.md`. For example:

```markdown
# Review the price cache

1. Check the lifetime and the monotonic clock.
   src/PriceCache.ts:1-2
2. Check the explanation for readers.
   docs/pricing.md:3
```

References must exist in that version; a path alone names the file’s whole change. `stet guide 1`
prints the saved guide. By default the agent writes one for the first version and for rounds that
changed more than the threads asked. **Guides in this repository: on | off** on Drafts changes that
policy; **ask the agent for a guide to the next version** requests one for this round.

## Viewed files and your last pass

Two marks help you go through a long change and come back to it later. They remember different things:

- **viewed** is per file. Tick it in the Files tab or on the file's header in the diff; no key does it. The file
  folds to its header (**▸** or `za` opens it and leaves the mark on), and the Files tab counts it: `2/3 viewed`,
  out of the files the diff shows (test files with only new code and lock files it folds away are counted apart,
  as `hidden`). The mark is on the change you saw, the file's text before and after, not on a version: the file
  stays viewed in every range that shows that change, or changes you ticked one after another (v1 → v2 and v2 → v3
  make v1 → v3 viewed). When the agent changes the file again, deletes it or puts back a text you viewed, that is
  a change you have not seen, and the file opens again. Nothing else marks it, so a file that changed after you
  viewed it looks like one you never ticked.
- **Your last pass** is one point per review: a version, or the code "now" was. **✓ Done up to v1** next to the
  title sets it to the new side of the diff, whatever the old side is; ticking the last file the diff shows does
  the same when that side is newer than your pass (or you have none yet). The header then says **✓ you went
  through v1**, and the strip marks the version with ✓. Unticking a file does not take the pass back; to move it
  back, open a range that ends at an older version and press **✓ Done up to** there.
- **since I last looked** is not a mark but a range: from your last pass to the newest code (the latest version,
  or "now" when the agent changed code after it). `v` opens it from any page (on the Changes page `v` selects
  lines, so there it is `Space r v`), and so do the chip next to the strip, the banner that says the agent handed
  over a version (it goes once you open a range that shows that version), and the link on the Round page. It
  shows every file that changed after your pass, ticked or not.

Use **viewed** within one pass, to keep track of the files of a long diff you have read. Use **✓ Done up to** (or let
the last tick set it) when the pass is over, so that next time you see only what the agent changed after it.

![Tick files viewed: they fold, the Files tab counts the files the diff shows](viewed-1.png)

![The last tick remembers your pass](viewed-2.png)

![The agent hands over v2: a banner says so until you open a range that shows it](viewed-3.png)

![The agent changed a viewed file in v2: it opens again, the others stay folded](viewed-4.png)

![Since you last looked: only what changed after your pass](viewed-5.png)

![The Round page links the same range](viewed-6.png)

## Images

A png, jpg, gif, webp, bmp, ico, avif or svg file in the diff shows as pictures with its size and bytes before
and after. A changed one can be compared four ways: **side by side**, **swipe** (a divider to drag), **onion
skin** (the new one over the old, with an opacity slider) and **difference** (the pixels that differ in
magenta, with how many and a box around all of them). Icons are enlarged without blur.

An SVG is text too: the button on its header (**‹/› code** / **▣ picture**) switches between the picture and the
code diff. It opens as a picture, or as code when lines of it already have threads, and a jump to one of its
lines (search, a thread on lines) shows the code. An area on an SVG is measured in its own units (its
`width` × `height`, or the viewBox), so it stays put however big the picture is drawn.

A drag on either image frames an area and opens the comment box under the picture: the thread is on that
area as other threads are on lines, a draft until you submit, with replies and resolve. Frames of the
threads on an image are drawn over it; a click opens the thread.

To frame a small detail, zoom in: **+** / **−**, **100%** and **fit** on the header, `Ctrl` + the wheel, or the
keys `+`, `-` and `0` over the picture. A zoomed picture scrolls in its frame (the wheel, or a drag with the
middle button), and you draw on it as before: the area is kept in the picture's own pixels. Old and new side
by side zoom and scroll together.

![An image in the diff, and an area framed for a thread](images-1.png)

![The pixels that differ](images-2.png)

The thread page shows the area, or the whole image with the frame, at the step you pick, and each step
of the timeline shows the area at that version. The frame stays where you drew it (scaled if the image was
re-exported at another size); the thread is `changed` when the image changed and `outdated` when it is gone.

![A thread on an area, before and after the agent's fix](images-3.png)

The agent cannot look at a page, so `stet thread show <id>` writes two PNGs under `.git/stet/shots/` and prints
their paths: the image with the area framed and the rest dimmed, and the area with a margin at full size
(small areas enlarged). The skill tells the agent to open them.

![What the agent opens: the image with the area framed](images-agent.png)

![And the area at full size](images-agent-crop.png)

## Markdown

A Markdown file of the diff shows rendered (`stet config set compare.markdown code` makes code the default, and
**‹/› code** on its header switches one file, keeping your place on the screen). In split view the old version and
the new one stand side by side, block facing block, so a reader sees what changed in the text as it reads, not in
the markup: the words that changed are marked, items and rows of a changed list or table face each other, and an
added one faces an empty slot. Like the code, it shows the changes with the text around them and folds the rest into
bars that open it a piece at a time; what you open shows in the code too, and **full file** shows all of it. Pictures
of the repository load at the version of their side; pictures from the web are not loaded, raw HTML stays text.

![The old and the new README side by side, with the changed words, a fold bar and a thread on a block](markdown-1.png)

Threads are still on lines, so the agent gets the same thread as from the code. A thread shows on the blocks its
lines are in; **+** beside a block, or `i` on the block under the cursor, starts one on the block's lines. The
cursor keys of the code move over the blocks, and **‹/›** beside a block shows its lines in the code. Search
finds matches in the rendered text. A thread's own page shows the file rendered as well, with the same button: the
blocks around the thread, and each step of its timeline old beside new with the changed words marked.

![A thread on a list item, and the buttons beside a block](markdown-2.png)

In unified view the text is one column: a block with a few words changed shows once with the changes in it, and so
does a list or a table, with added items and rows marked and removed ones struck through where they were. A block
that was rewritten or became another kind of block shows its old version, marked "was", above the new one.

![The same change in unified view](markdown-3.png)

## Git state and fresh data

The header says where the branch is in git: `pushed`, `↑2 not pushed` (commits its remote branch does not
have), `not pushed · 3 commits` when no remote has the branch, `↓1` when the remote is ahead (as of the last
fetch), and how many files are staged, not staged and new. Each file in the Files tab and on its header in the
diff has the same mark: `not staged`, `staged`, `partly staged`, `new`, and `↑` when commits that are not
pushed changed it. A click on the line (or `Space g s`) lists the commits and the files.

In a review of the index (`stet init --staged`) every file of the review is staged, so that mark is left out;
instead the header counts the files that are **not in the review** because their changes are not staged, and
the list says so.

The page keeps itself up to date. Replies, resolves and versions arrive as they happen, and so do read marks,
viewed files, your last pass and settings changed in another tab or by `stet read` and `stet config set`; the
server also looks at the worktree every few seconds while a page is open. When the agent edits code without handing over a
version, **↻ N files changed** appears next to "now": the page does not redraw under you, `R` (or a click)
re-reads "now". When the server stops, the header says **offline · retrying**; the page catches up when the
server is back. A restarted server takes the port it had, so open tabs keep working; one of another stet build
(after an upgrade) makes them reload.

![The header, the Files tab and the file header with the git state; the agent changed a file](live-1.png)

![The list of commits and files](live-2.png)

## Test files that only add code are folded

Nothing to switch on: the Changes page folds them by itself. The header says how many are folded and how
many changed tests stay; `Space u t` shows or hides the folded ones.

![The folded tests in the header and in the Files tab](tests-1.png)

![The folded tests shown at the end of the diff](tests-2.png)

A test file folds when it matches `compare.tests` and only adds lines. It stays in the diff, with ⚠ and
the reason, when it removes or changes a line, adds a skip marker (`compare.skip_markers`: `@Ignore`,
`@Disabled`, `.skip(`, …), is deleted, or has a thread on the diff. Which paths are tests:

```bash
stet config set compare.tests "**/src/test/**,**/src/androidTest/**,**/*Test.kt"
```

## Check the agent's claim without leaving the thread

The agent says "fixed" but the thread's lines did not change. Find the usages of a name, open a hit next
to the conversation and quote it in the reply.

![Start: double-click a name in the thread's code](check-claim-1.png)

![Search results, the file preview and the quote in the reply](check-claim-2.png)

## Where a fix came from

On the changed line, press `Space g b`: the box shows which version brought its current text, which
review round it answered, and any related `fixed` or `answered` threads. A thread on the lines comes
first; **(named)** means the reply named the file, and **(same file)** means a fix elsewhere in that
file. These are clues to inspect, not proof that the fix is correct.

The version link opens its change at those lines; the thread link opens its discussion. `Esc` or
moving the cursor closes the box. It also works on a rendered Markdown block or a thread’s shown code.
The agent can read the same provenance with `stet blame src/PriceCache.ts:5 --at 2`.

![Blame connects a changed line with its version, round and fixed thread](blame-1.png)

## Ask for old code back

In a thread’s **Then** view, or **At step** on an older version, **Restore as in vN** asks the agent to
put the thread’s original lines back exactly. To request another range, select the older lines; its
comment box offers the same action. The old side of a comparison between versions offers it too.

![The Then view offers the original commented line as a restore request](restore-1.png)

Stet saves a draft containing the old text and version; it does not write the working tree. Check the
request on **Drafts**, discard it if necessary, or submit the review to send it to the agent.

![The Drafts page shows the exact text and source version of the restore request](restore-2.png)

## Compare commits

**commits…** on the Changes page (or `Space g c`) lists the commits of the branch, newest first, with the
changes not committed yet on top. A click on a message shows that commit alone; **first** and **last** pick the
oldest and the newest commit to show, both included (the strip above then shows the two code states the
diff runs between: the parent of the first commit and the last one). `Esc` closes the list.

![The commit list on the Changes page](commits-1.png)

![Three commits picked: the title, the strip and the bar say what is shown](commits-2.png)

A tag `v2` on a commit means version 2 is that commit (`stet version create --at <commit>`); `v2+` means it
was taken on top of that commit, with the working tree or the staged changes.

## Long conversations

A thread opens where you stopped reading. Long messages you have read fold, and keys move a cursor over
the messages the way `j` / `k` move one over the diff.

To point someone to a particular reply, press **Copy link** in that message's header. Opening the link
unfolds and highlights the message and scrolls to it. The timestamp is a link to the same message.

![A thread opens at the first new message](conversation-1.png)

![The message cursor and a folded message](conversation-2.png)

A file named in a message, such as `src/Clock.ts:1`, appears as a compact **Clock.ts:1** link once
Stet finds it in the review. Hover or focus the link for the full path and message snapshot.
Markdown links with a repeated path label are shortened too; descriptive labels keep their wording.
It opens a preview over the thread’s code, at the snapshot of that message, while the discussion stays
visible. **Copy link** in the message header and its timestamp point to that particular reply.

![Locate a file reference and a message’s own permalink in the conversation](message-links-1.png)

Read the version label: an old reply can show old code. **in vN** (here **in v2**) follows those lines in the newest
version. Browser **Back**, `Ctrl+O` or `Esc` closes the preview; **Forward** opens it again.
A deleted file opens its last available source and says the branch deletes it; an ambiguous basename
opens the file finder. A message permalink unfolds and highlights its target reply.

![The preview labels the message snapshot and offers the same lines in the latest version](message-links-2.png)

## Replaced and deleted code

The versions above the code identify the earlier source and the selected version. A thread on replaced
lines stays marked on the old side, so its replacement does not appear to be the originally commented code.
The sticky card above the discussion explicitly says the commented code is absent from the selected revision.
**View current code** opens the latest source; **See removal** opens the two versions where it disappeared.
The removal link appears only when that transition can be verified.

![A replacement keeps the thread on the earlier side and names both versions](thread-history-replaced.png)

Deleted code remains available in a separate **History** frame with its version and old line numbers.
The selected version explicitly has no such code. Deleting a file or lines does not resolve its discussion.
**View current code** shows the actual selected file, or an empty state when that file no longer exists.
The empty state lists other current files in the same folder. Historical code remains in **Diff** and **Then**.

![Confirmed deletion has an empty selected version and an explicitly historical fragment](thread-history-deleted.png)

When Stet cannot locate an anchor reliably, it says that deletion is not confirmed. The historical
source stays available without a deletion claim.

![A lost anchor is distinct from confirmed deletion](thread-history-unlocated.png)

Partial changes have their own message. If nine of ten original lines are restored, the card reports
one changed line and nine unchanged lines, and keeps the discussion open. It stays visible as replies scroll.

![A partial restoration keeps nine original lines and one edit](thread-history-partial.png)

When a code warning stays above the conversation, the sticky message count and unread controls sit
immediately below it. The usual space and thread card remain when you scroll back to the start;
wrapped warnings and swapped columns keep the same behavior.

![The sticky code warning and message controls meet while the conversation scrolls](thread-history-sticky.png)

## Files are ordered by kind

Code first, then resources, build and config, changed tests, mocks, docs, and the folded groups last.
Within a group the path order stays. This is the `kinds` preset, the default of `compare.order`. Another
order, for example docs first, is groups of your own:

```bash
stet config set compare.order "docs: **/*.md; code; config: **/*.json, **/*.xml, **/*.gradle.kts; tests"
```

![The Files tab and the diff in the same order](order-1.png)

## Authorize one exact commit

When the author prepares a [publication plan](../publication.md), Round and Drafts show its exact
version, branch, message and attribution. Ordinary code approval grants no publication permission.
Select **Allow one commit**, then **Approve vN and authorize commit**. The agent requests execution
separately; the executor checks the current content and permission again.

![Review the exact action and explicitly select its permission](publication-1.png)

![One commit is authorized, with pause and revocation available](publication-2.png)

This is **Local checks**, which processes running as the same OS user can bypass. Push/MR/merge and
Protected approval are not implemented. Pause, revocation, expiry and later review changes stop
future dispatch; they do not undo an action already sent.
