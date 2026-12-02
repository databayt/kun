# Workflow — Work Directly on Main

**No branches. No worktrees. No PRs.** Every change is committed and pushed straight to `main`.
A standing, deliberate decision — **never reintroduce branch / PR / worktree steps.** Why:
concurrent sessions across worktrees kept resetting `main` under each other
(`git reset --hard origin/main`, "merge-all-worktrees" deploys) and orphaned commits and
uncommitted work; for a small team, branches + PRs cost more than the review they bought.

`IDEA → ISSUE → EDIT → COMMIT (Refs #N) → PUSH (main) → DEPLOY → VERIFY → ACCEPT`

**Issues are the ledger** (databayt/kun#214): work that never touched an issue did not happen —
it earns no points, carries no evidence, and cannot be challenged. Technical or not, every unit
of work has an issue.

1. **Stay on `main`.** Never `git checkout -b`, never `git worktree add`. A session that finds
   itself on another branch or in a worktree returns to the main working tree on `main` before
   anything else. Right before every commit, `git branch --show-current` must print `main`.
2. **Issue — required. No issue, no commit; no escape.** Find or create it first, born ready
   for the ledger (priority, type, dept, `rate:<n>`, `for:<login>`):
   `node ~/kun/scripts/issues/ensure.mjs --repo <repo> --title "<what>" --type <feature|bug|chore|docs|refactor|ops> [--dept <d>] [--rate <n>] [--for <login>]`.
   Never a bare `gh issue create`. Taxonomy: `.claude/issues.json` (`P0` drop everything ·
   `P1` this week · `P2` this sprint · `P3` backlog). Both commit gates — the PreToolUse
   `issue-gate.sh` and the git `commit-msg` hook — refuse a message that names no existing open issue.
3. **Commit — conventional, atomic, often.** Small commits are the safety net that replaces
   branches; uncommitted work is what gets lost. `<type>: <description ≤72 chars, present tense>`,
   a body that explains WHY (the diff shows what), `Refs #N` (or `databayt/<repo>#N`), then the attribution trailers the harness supplies — never hardcode a model
   name in a footer. Types: `feat` `fix` `chore` `docs` `refactor` `test` `perf` `style`.
   The index is shared by every session in the tree: commit with explicit paths in one command
   (`git commit -m "…" -- <paths>`; `git add` new files on the same command line) so another
   session's commit can't swallow your staged files.
4. **Push:** `git pull --rebase origin main && git push origin main` — the rebase stacks
   concurrent commits instead of merging. **Never force-push `main`**, and never
   `git reset --hard origin/main` over others' work in progress.
5. **Deploy:** a repo with a `wrangler.jsonc` does not deploy on push — run the `deploy` skill
   (it routes by platform). Any other repo follows its own platform's lane.
6. **Verify:** `/watch` — screenshot prod, check console + network, confirm the change works.
7. **Accept:** move the issue to `status:review` with its acceptance checklist ticked. The accept
   loop (`.claude/scripts/accept.mjs`) closes it on evidence and the ledger scores it; the
   department lead may `challenge`. Prefer `Refs` over `Closes`: a `Closes` commit closes the issue
   without a verdict, and the accept loop has to reopen it to judge it.
