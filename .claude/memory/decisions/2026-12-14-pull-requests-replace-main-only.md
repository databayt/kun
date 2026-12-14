# Pull requests replace main-only: the startup-standard Git workflow

**ID**: D-20261214-pull-requests-replace-main-only
**Date**: 2026-12-14
**Decided by**: founder
**Type**: 2 (reversible)
**Status**: decided
**Reviewed-by**: 2026-12-28
**Tags**: #engineering #workflow #github #delivery

## Decision

databayt stops committing straight to `main`. Changes land the way a well-established startup lands them: `main` is protected, each change gets one short-lived branch in its own working tree, a pull request, fast required checks, review by risk (Ship, Show, Ask), an automatic squash merge, and deploys only from a green commit. This replaces the rule "no branches, no worktrees, no PRs". The switch is per repo: kun pilots for two weeks, then machine, mkan and hogwarts, each only after the one before meets the pilot targets. A repo stays main-only until its own flip (`.claude/flow.json` says which is on which). Abdout's words: "what a well-established startup does" and "i want the standard branch, tree, pull request like professional startups". Work is tracked in databayt/kun#463.

## Context

Measured on 2026-12-14 from git and `gh`:

- machine: none of the last 100 commits on `main` belongs to a passing CI run (87 failed). The last green run was on 12 December, and v0.3.14 and v0.3.15 were tagged after it.
- mkan: 47 failed, 11 passed. kun: 57 passed, 5 failed.
- hogwarts runs typecheck, lint, test and build only on pull requests, and only Dependabot opens those. A push to `main` gets CodeQL and a Playwright suite that has never passed.
- Every commit in 60 days is from one account. 27–36% of commits change more than 400 lines.
- kun, machine and mkan have no protection on `main`; hogwarts requires a pull request and four checks, with admins exempt.
- GitHub can enforce required checks only on a commit that already exists on another branch, so "push straight to main" and "the server keeps main green" cannot both hold.

The research does not force this choice: DORA and trunkbaseddevelopment.com both allow direct pushes to trunk for a very small team. The case rests on the red `main`, GitHub's constraint, and about 20 agent commits a day per repo.

The earlier branch attempt failed because sessions reset `main` under each other, deploys merged every worktree locally, and work was orphaned. Those were local merges and resets. In this flow nobody merges or resets locally: `main` moves only on GitHub, the local `main` only fast-forwards, and a working tree is removed only by a script, after its pull request merged and its tree is clean.

One deviation from the startup norm: required approvals are 0, because one account opens and merges everything and cannot approve its own pull request. A person is needed only on Ask paths (migrations, auth, payments, tenant isolation, production-data scripts, CI, release and deploy config, the engine's own hooks). When a second person commits regularly, Show also needs a human approval.

Canon: The Lean Startup (#6), measure with actionable metrics. The pilot has numbers it must meet before any other repo is flipped.

## Expected outcome

- **Success looks like**: after 14 days on kun, 95% or more of runs on `main` pass, no direct pushes, median open-to-merge 30 minutes or less for Ship and Show, 15% or fewer pull requests over 400 lines, no branch older than 24 hours at the daily sweep, no working tree left with unmerged work.
- **Failure looks like**: pull requests queue up and sessions wait on each other; a working tree with unmerged work is lost; unattended jobs (memory sync, long mode, the weekly) stop landing their changes; or the Mac runs out of disk.
- **Probability of success**: 0.65
- **Reasoning**: kun's CI takes 2 minutes and is already mostly green, so automatic merge should keep pace with the volume. The risk is in the working trees: one Mac, 6 GB free on the day of the decision, several sessions at once, and six unattended writers that must be rerouted before the flip.

## Alternatives considered

1. **Stay main-only and add controls** (a fast CI verdict per push, a hook that allows only a fix or a revert while `main` is red, releases only from green): cheaper and allowed by the research, but nothing on the server stops a red commit, and the measurements show that an unenforced rule did not hold.
2. **Gated landing without pull requests** (push to a holding ref, a bot moves `main` on green): keeps `main` green, but it is a home-made merge queue that no new teammate or outside contributor already knows.
3. **Do nothing**: `main` stays red in three of four repos and releases keep being cut from commits that never passed CI.

## Action

- Owner: Abdout, with Claude Code
- Due: stages 0 and 1 this week; the kun flip when the Mac has 20 GB free
- Next checkpoint: 2026-12-28 (is kun flipped, and what do the first numbers say)

## Review (filled at reviewed-by date)

- **Actual outcome**: ...
- **Was the prediction right?** (yes/no/partially)
- **Was the decision right** (independent of outcome)? (yes/no)
- **Lesson**: ...
