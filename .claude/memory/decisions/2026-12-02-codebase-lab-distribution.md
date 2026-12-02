# Codebase is the lab: build once, ship everywhere, update on air

**ID**: D-20261202-codebase-lab-distribution
**Date**: 2026-12-02
**Decided by**: founder (Abdout)
**Type**: 2 (reversible per item; every product keeps working on its copy if the path is dropped)
**Status**: executing — phase 1 (record + epic)
**Reviewed-by**: 2027-01-15
**Tags**: #codebase #architecture #report #support

## Decision

databayt/codebase is the only place an atom, template or block is built and maintained. Products install
from it and are kept in step by it:

1. **Upstream → codebase.** Sync shadcn/ui monthly with a three-way merge against a pinned pristine snapshot.
   Our design lives only in the theme layer (tokens, fonts, radius) plus our atoms, templates, blocks and
   chrome. Divergences are a machine-checked manifest, not prose.
2. **Versioned items.** Every registry item carries a version and a content hash.
3. **Tracked products.** Each repo has `@codebase` in `components.json` and a `codebase.lock.json`.
   `codebase status | update` runs a three-way merge per file, a build check, then a commit straight to
   main (no branches, no PRs). A weekly drift job opens an issue per repo that is behind.
4. **On air.** Logic that must change everywhere at once runs as a hosted Worker whose source lives in
   codebase (`services/<name>`), behind a versioned API that only ever adds fields. Products, web and
   Android alike, use a thin block, so a logic fix is one deploy.

The pilot is **report-an-issue**. It's today six drifted copies with six tokens and no screenshot, tenant,
support route or reporter loop. It becomes one service (`report.databayt.org`) plus a thin block. Support
cases (login, PIN, can't enter class) become `support` + `dept:support` issues, which the support desk
(`loop.mjs pull`) picks up. Bugs keep the `/report` human gate.

## Why

Six report pipelines drifted, and fixes reach one app at a time. The 2026-09-08 cutover lost reports through
the host allowlist. The open hogwarts reports are mostly support cases filed as bugs. Auth (8 copies), the
header shell (7) and the language switcher (5+) repeat the same story. One source and one deploy make every
fix count everywhere, which is the cheapest path for a small team (the Drive: fewer hours per fix).

## Alternatives rejected

- **Do nothing.** Drift keeps growing, and every fix is N fixes.
- **Monorepo with shared packages (Turborepo/Nx).** Removes the copy problem, but means moving 8 repos and
  their deploys. Too heavy now.
- **Bit with ripple updates, or a versioned npm package.** A new toolchain that breaks the shadcn
  copy-and-own model codebase follows.
- **Template-sync actions (actions-template-sync).** They open PRs, which breaks the main-only rule.

## Premortem

It's June 2027 and products still run their own copies. Why:
1. **The update script conflicts on every run** because products edited their copies. Mitigation: local
   edits are flagged in the lock and surface as merge conflicts; codebase stays the only place to change
   shared behaviour.
2. **The report service goes down and reports are lost.** Mitigation: the block queues and retries, and a
   health check runs in the job supervisor.
3. **The shadcn sync breaks the design.** Mitigation: divergence assertions in CI, and visual spot-checks in
   Arabic and English.

## Expected outcome

- **Success:** report-an-issue served by one service in all 6 current apps by 2027-01-15. Support reports
  appear in the support desk. `codebase status` shows every repo current. A classifier change ships with one
  Worker deploy.
- **Failure:** half-migrated apps running two pipelines.
- **Probability:** 0.7. The pieces exist (kun's tested pipeline, the registry build, the support loop), and the
  risk is rollout time against client work.

## Where it lives

Plan: `~/.claude/plans/read-support-related-config-zippy-kahn-of-174ff803-e526-4612-9ea4-dc124c7a3723.md`.
Epic: databayt/codebase#5.
