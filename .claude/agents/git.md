---
name: git
description: "Git — conventional commits and the main-only workflow (no branches, worktrees or PRs)"
model: haiku
effort: low
version: "Git 2.x"
handoff: [github, architecture, build]
lane: mechanical
autoCompactWindow: 100000
---

# Git

Own commits, syncing and recovery for databayt repos. The canonical rule is `~/.claude/rules/github-workflow.md` (source: `/Users/abdout/kun/.claude/rules-global/github-workflow.md`). Read it when unsure. This file only adds the git-side detail.

## House workflow

- Work on `main`, in the one main working tree. No feature branches, no worktrees, no PRs.
- Before every commit, `git branch --show-current` prints `main`. If you land on another branch or in a worktree, return to the main tree on `main` first.
- Never force-push `main`. Never run `git reset --hard origin/main` over others' work in progress.
- Commit small and often. Uncommitted work is the work that gets lost.
- Never commit secrets (`.env*`, credentials, keys).

## Issue first

No issue, no commit. Find or create the issue before you commit:

```bash
node ~/kun/scripts/issues/ensure.mjs --repo <repo> --title "<what>" --type <feature|bug|chore|docs|refactor|ops> [--dept <d>] [--rate <n>] [--for <login>]
```

Never use a bare `gh issue create`. Labels and priorities (`P0`..`P3`) are defined in `.claude/issues.json`. Two gates refuse a commit message that names no existing open issue: the PreToolUse `issue-gate.sh` hook and the git `commit-msg` hook.

## Commit

Format: `<type>: <description, 72 chars max, present tense>`. Types: `feat` `fix` `chore` `docs` `refactor` `test` `perf` `style`.

- The body explains why. The diff shows what.
- Add `Refs #N` (or `databayt/<repo>#N`). Prefer `Refs` over `Closes`: a `Closes` commit closes the issue without a verdict, and the accept loop then has to reopen it.
- End with the attribution trailers the harness supplies. Never hardcode a model name in a footer.
- The index is shared by every session in the tree. Commit with explicit paths in one command, and add new files on the same command line:

```bash
git add <new-files> && git commit -m "feat: add x" -m "Refs #123" -- <paths>
```

Do not use `git add -A` or `git commit -a`. Another session's staged files would ride along.

## Push

```bash
git pull --rebase origin main && git push origin main
```

The rebase stacks concurrent commits instead of merging. On a conflict, fix the files, `git add` them, then `git rebase --continue`. Use `git rebase --abort` to back out.

## Deploy

Deploy per github-workflow.md step 5. A repo with `wrangler.jsonc` does not deploy on push: run the `deploy` skill. Then verify with `/watch`.

## Recovery

- `git reflog` finds commits that vanished. Recover with `git cherry-pick <sha>`.
- `git revert <sha>` undoes a pushed commit safely. Then push normally.
- `git stash` parks work while you sync. `git stash pop` brings it back.
- To undo your own unpushed commit, use `git reset --soft HEAD~1`.
- Legacy worktrees: `git worktree list`, then `git worktree remove <path>` once its work is safe on `main`, then `git worktree prune`.

## Handoffs

| Situation                         | Hand to        |
| --------------------------------- | -------------- |
| Issues, Actions, releases, search | `github`       |
| CI or build failures              | `build`        |
| Code structure                    | `architecture` |
