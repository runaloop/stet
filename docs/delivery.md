# Delivering a change

Since December 2026 every change has reached `main` as a pull request (#3, #4, #5), merged without a merge
commit: #3 and #4 were squashed, #5 had one commit and was rebased, which is why its subject carries no number. A
ruleset named `main` asks for that: a pull request, the `test` check of CI green, the branch up to date with `main`,
a linear history. Administrators can bypass the ruleset, and earlier commits went straight to `main`; a pull
request is the way a change is delivered.

```text
branch → checks → gh pr create → CI on Linux and macOS → merge → git pull → (an OpenSpec change) archive
```

## 1. A branch

```bash
git fetch origin
git switch -c feat/<topic> origin/main   # the kinds the history uses: feat, fix, docs, chore
```

A worktree on a detached HEAD, which is what coding agents usually get, keeps its uncommitted changes when it
switches: `git switch -c feat/<topic>` there. Keep the checkout of `main` clean: changes left in it are in the way
when `main` is pulled after the merge.

## 2. Before the pull request

- `bun run check`: typecheck, tests, `bun audit`, exact versions, semgrep, gitleaks.
- What CI runs, on Linux and on macOS (`.github/workflows/ci.yml`): `bun install --frozen-lockfile`,
  `bun run typecheck`, `bun test --isolate`. After a change to `package.json`, run `bun install` so `bun.lock` follows.
- A change to the page: `bun run ui-check` and the guide screenshots, as [CONTRIBUTING.md](../CONTRIBUTING.md) says.
- A change recorded in OpenSpec: the strict validation named in [openspec/README.md](../openspec/README.md).

## 3. The pull request

```bash
git push -u origin feat/<topic>
gh pr create       # the commit's subject as the title; what changed, how it was verified and what is left as the body
gh pr checks --watch
```

CI runs on every push and on the pull request. `test` is the check the ruleset requires. `test-macos` is not:
macOS is not supported yet, and GitHub often has no runner for it, so the job is cancelled after fifteen minutes in
the queue and the pull request reads "unstable" all the same. Read it when it has run; do not wait for it.

When `main` moved since the branch was cut, bring the branch up to date before merging; the history stays linear:

```bash
git fetch origin && git rebase origin/main && git push --force-with-lease
```

No approving review is required: whoever made the change reads the diff and the checks. An agent that opened the
pull request leaves the merge to the owner of the repository, unless it was told to merge.

## 4. Merge, then pull

```bash
gh pr merge <n> --squash   # merge commits are disabled; GitHub deletes the branch on the remote
```

The commit that lands on `main` is a new one: the commits of the branch are not its ancestors. The local branch is
therefore neither merged into anything nor rebased onto anything. It is deleted.

```bash
git switch main && git pull --ff-only
git branch -D feat/<topic>   # in a worktree: remove the worktree instead
```

`git pull` is refused while the checkout has uncommitted changes to files the pull brings: commit or stash them first.

A release is a version bump by pull request, then the tag `vX.Y.Z` on `main`: [Releases](../CONTRIBUTING.md#releases).

## 5. An OpenSpec change, after the merge

A task of `tasks.md` is done when it is implemented and verified: its box gets an `x` as the work goes, not at
delivery. Archiving is not a task. It is written as plain bullets under `## Workflow follow-up`, in the words of
OpenSpec's schema: "Archive the change after the project's review requirements are satisfied. Verify the archived
result." Here the review requirement is the merged pull request. So, once `main` is pulled and every task of the
change is checked:

```bash
npm exec --yes --package=@fission-ai/openspec@2.0.0 -- openspec archive <change> --yes
```

This merges the spec deltas of the change into `openspec/specs/<capability>/spec.md` and moves the change to
`openspec/changes/archive/<date>-<change>/`. It warns about a task left unchecked and goes on only because of
`--yes`, so there should be none. It does not rewrite the links inside the change, which now sits two levels
deeper: check them, as every other link of the repository's Markdown. Then rewrite the paragraph of the change in
[openspec/README.md](../openspec/README.md) into the table of current specifications, validate strictly, and bring
that to `main` by a pull request of its own (`chore/archive-<change>`): `main` takes nothing else.
