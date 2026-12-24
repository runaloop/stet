# Delivering a change

A change is delivered once it is accepted:

```text
development → review and acceptance → rework → acceptance again → approval → delivery
```

The agent asks for the approval once and delivers everything it covers. Three rules keep a delivery short: one
approval is the whole chain, the macOS job is not waited for, and a red check outside the change gets one rerun.

## 1. Development and acceptance

- Work on a branch off `main`: `feat/<topic>`, `fix/<topic>`, `docs/<topic>` or `chore/<topic>`. A worktree on a
  detached HEAD keeps its uncommitted changes: `git switch -c feat/<topic>` there.
- Open the pull request before the review. Review, rework and the second acceptance happen on it, and CI runs on
  every push: `git push -u origin <branch>`, then `gh pr create`.
- Before asking for acceptance: `bun run check`; for a change to the page, `bun run ui-check` and the guide
  screenshots as [CONTRIBUTING.md](../CONTRIBUTING.md) says; for a change recorded in OpenSpec, the strict
  validation named in [openspec/README.md](../openspec/README.md).

## 2. Approval

Delivery starts only by an explicit approval. The agent asks for it when the pull request is ready and the check
the ruleset of `main` requires is green, and reads no earlier remark as one. One approval covers the whole chain up
to the updated local build: no stops and no questions inside it, and one report at the end. Until then nothing is
merged and `main` is not touched.

## 3. Delivery through gh (the default)

1. The required check is `test` on Linux. The macOS job is not required, macOS is not supported yet, and GitHub
   often has no runner for it: do not wait for it. When `test` is red for a reason outside the change (a flaky
   test, a runner that was never given, a job that hung), rerun it once. Red again: stop, say so in two lines, and
   ask whether to deliver locally (section 4).
2. Merge: `gh pr merge <n> --squash`. Merge commits are disabled and GitHub deletes the branch. The commits of the
   branch are not ancestors of `main`, so the local branch is deleted and not merged: `git branch -D <branch>`.
3. A change recorded in OpenSpec is archived in the same pass, as its schema asks once the review requirement is
   satisfied, and the merged pull request is that requirement. On a branch `chore/archive-<change>` off the updated
   `main`:

   ```bash
   npm exec --yes --package=@fission-ai/openspec@2.0.0 -- openspec archive <change> --yes
   ```

   It moves the change to `openspec/changes/archive/<date>-<change>/` and merges its deltas into
   `openspec/specs/`. It does not rewrite the links inside the change, which now sits two levels deeper: check
   them. Rewrite the paragraph of the change in [openspec/README.md](../openspec/README.md) into the current
   specifications, validate strictly, open the pull request and merge it once its `test` is green.
4. Update the local build (section 5).

## 4. Delivery locally

Only when the approval says so; otherwise section 3. Administrators may bypass the ruleset of `main`, which is
what makes this possible, and the history stays linear. In the checkout of `main`:

```bash
git fetch origin && git merge --ff-only <branch>   # rebase the branch onto main first when main moved
git push origin main
```

An OpenSpec change is archived the same way, committed to `main` directly. Then update the local build (section 5).

## 5. The local build

`main` has one checkout, the one `git worktree list` shows on it. The installed binary is `~/.local/bin/stet`.

```bash
git switch main && git pull --ff-only
bun install --frozen-lockfile
bun run install:local        # bun run build, then dist/stet is copied to ~/.local/bin/stet
```

Uncommitted work in that checkout is not lost and not guessed at. First tell, changing nothing, whether the update
applies over it:

```bash
S=$(git stash create)
[ -n "$S" ] && git merge-tree --write-tree --merge-base=HEAD origin/main "$S"
```

An empty `S` means there is nothing to reconcile: pull. Exit status 0 means the work and the update do not meet:
`git stash`, `git pull --ff-only`, `git stash pop`. Exit status 1 comes with a `CONFLICT` line: stop, name the
files, and leave the update to the owner of the work. (`git stash create` looks at tracked files only; an untracked
file in the way of the update makes `git pull` refuse and change nothing.)

A release is a version bump by pull request, then the tag `vX.Y.Z` on `main`: [Releases](../CONTRIBUTING.md#releases).
