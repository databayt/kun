---
name: feature
description: Full pipeline — idea to production (chains every stage)
when_to_use: "Use when Abdout asks to build a feature end to end, take an idea to production, or names a new feature to ship — the orchestrator that chains every stage on one GitHub issue, pausing once for spec approval, unlike the single-stage /idea, /spec, /schema, /code, /wire, /check, /ship and /watch. Triggers on: feature <name> [product], build <feature> end to end, full pipeline idea→production."
argument-hint: <name> [product] [--from <stage>]
lane: judge
effort: high
---

# Feature Pipeline — Idea to Production

The compound orchestrator. Chains all pipeline stages to take a feature from idea to customer's hands.

## Usage

- `/feature billing` — full pipeline for "billing" feature
- `/feature billing hogwarts` — scoped to hogwarts product
- `/feature #42` — resume pipeline from existing issue
- `/feature billing --from schema` — enter pipeline at a specific stage

## Argument: $ARGUMENTS

## Instructions

Parse arguments:

- First word = feature name (or `#N` for existing issue)
- Second word = product scope — optional. Valid ids = any product in `.claude/memory/repositories.json` (currently hogwarts, souq, mkan, shifa, sijillee, moallimee); products with `status: "planned"` have no repo yet, so scope them for naming/spec only and say so.
- `--from <stage>` = skip to a specific stage (idea, spec, plan, tasks, schema, code, wire, check, ship, watch)

### Pipeline

Execute stages in order. Each stage appends progress to the GitHub issue. Stop on failure after max retries.

```
IDEA → SPEC → [human approval] → PLAN → TASKS → READY → SCHEMA → CODE → WIRE → CHECK → SHIP → WATCH
```

Each stage runs on a lane (`engine.json → lanes`). This skill is the orchestrator and stays in the main loop; it hands a stage's heavy work to that lane's agent with a written brief, and keeps the decisions:

| Stage | Lane | How it runs |
| --- | --- | --- |
| IDEA | build | main loop, medium effort — a structured issue |
| SPEC, PLAN | judge | main loop, high effort — the decisions, then the one human gate |
| TASKS | build | the breakdown; it tags every task with its own lane |
| READY | judge | the cross-artifact check |
| SCHEMA | judge | a migration touches live data: decide in the main loop, then a build agent writes the model and Zod |
| CODE, WIRE | build | build agents (sonnet, medium), one written brief per task from the breakdown |
| CHECK | build | `pnpm tsc` and the build are scripts; the fix loop is build work |
| SHIP | judge | a production deploy — main loop, and it waits for Abdout's word |
| WATCH | research | a sonnet fork that reads the live page and reports |

When a breakdown exists, dispatch by each task's tag (`[build]`, `[judge]`, `[lookup]`, `[script]`) rather than by its stage. A brief for a build agent names the files, the mirror target, the pattern card and the verify step — it knows nothing else. Review what comes back before the next task depends on it.

PLAN, TASKS, and READY are **optional as a trio** — they add architecture rigor for non-trivial features, but a typo fix or single-field change should skip straight to SCHEMA (or be a `/report`, not a `/feature`). For a small change, note "trivial — skipping plan/tasks/ready" on the issue and continue.

### Stage 1: IDEA — Capture

If `$ARGUMENTS` is `#N`, read that issue and skip to Stage 2.

Otherwise, check if an issue already exists:

```bash
gh issue list --repo <repo> --search "<feature-name> type:feature" --state open
```

If no issue exists, execute the `idea` workflow:

1. Create structured GitHub issue with feature name, user story, acceptance criteria — through `scripts/issues/ensure.mjs` (never a bare `gh issue create`), so it is born with `P#`, `type:feature`, `dept:`, `rate:` and `for:`
2. Add product scope as an extra `--label`
3. Capture the issue number for subsequent stages

### Stage 2: SPEC — Specify

Check if the issue already has a spec comment (look for `## Technical Spec` in comments).

If no spec exists, execute the `spec` workflow:

1. Read the target product's schema, page structure, and CLAUDE.md
2. Generate: data model sketch, file plan, acceptance criteria
3. Append spec as comment on the issue

**PAUSE**: Ask the human — "Spec ready. Proceed with implementation? (Y/n)"

If denied, stop. The issue has the spec for later.

### Stage 2.5: PLAN — Architecture (optional)

For non-trivial features, execute the `plan` workflow (`.claude/skills/plan/SKILL.md`):

1. Read the approved spec from the issue
2. Delegate architecture judgment to `tech` + `architecture`
3. Append an `## Implementation Plan` comment (pattern choices, decisions, mirror target, tradeoffs, risks)

Skip for trivial changes — note "trivial — skipping plan" on the issue.

### Stage 2.6: TASKS — Breakdown (optional)

For non-trivial features, execute the `tasks` workflow (`.claude/skills/tasks/SKILL.md`):

1. Read the plan from the issue
2. Decompose into dependency-ordered tasks mapped to stages
3. Append a `## Task Breakdown` checklist comment

Skip for trivial changes — note "trivial — skipping tasks" on the issue.

### Stage 2.7: READY — Cross-artifact gate (runs whenever PLAN/TASKS ran)

A **read-only** consistency check before any code — spec-kit's `analyze` semantics, wired into the chain:

1. **Coverage** — every acceptance criterion maps to ≥1 task; every task traces back to the spec (no orphans, no gaps)
2. **Conflict** — plan and tasks against the approved spec; silent drift is a finding
3. **Constitution** — any conflict with the rule corpus (`~/.claude/rules/` and the repo's `.claude/rules/`) or the product's CLAUDE.md constraints is automatically **CRITICAL**; fix the artifact, never dilute the rule
4. **Verdict** — `PASS` → continue silently · `CONCERNS` → list findings on the issue, continue · `FAIL` (any CRITICAL) → stop, label `pipeline:blocked`, report

Never edit artifacts during READY — remediation happens in the stage that owns the artifact (spec/plan/tasks), then READY re-runs.

### Stage 3: SCHEMA — Data Layer

Execute the `schema` workflow:

1. Read spec from issue comments
2. Create Prisma model + migration
3. Create Zod validation schemas
4. Verify: `pnpm tsc --noEmit`

Append to issue: "Schema stage complete. Models: [list]. Migration: [name]."

### Stage 4: CODE — Logic Layer

Execute the `code` workflow:

1. Read schema and types from Stage 3
2. Create server actions with auth + validation + tenant isolation
3. Create authorization rules
4. Verify: `pnpm tsc --noEmit`

Append to issue: "Code stage complete. Actions: [list]."

### Stage 5: WIRE — UI Layer

Execute the `wire` workflow:

1. Read actions and types from Stage 4
2. Create page (mirror pattern), content component, form, table columns
3. Add i18n dictionary keys (en + ar)
4. Verify: `pnpm build`

Append to issue: "Wire stage complete. Pages: [list]. Components: [list]."

### Stage 6: CHECK — Quality Gate

Execute the `check` workflow:

1. `pnpm tsc --noEmit` (fix loop, max 5)
2. `pnpm build` (fix loop, max 5)
3. Navigate to the new page with browser MCP, screenshot, verify it renders
4. Run tests if they exist

Append to issue: "Check stage complete. Build: pass. Visual: verified."

### Stage 7: SHIP — Deploy

1. Stage and commit all new files:

   ```bash
   git add <all files created in stages 3-5>
   git commit -m "feat: add <feature-name>

   Refs #<issue-number>"
   ```

   Use `Refs #N`, never `Closes #N`: the issue is closed by the department lead's accept loop, not by a push (databayt/kun#214).

   End the message with the attribution trailer the harness supplies (it names the model actually running) — never hardcode a model name.

2. Push to main
3. Deploy via `/deploy` — it routes by platform (a repo with `wrangler.jsonc` takes the Cloudflare lane; Vercel is legacy)
4. Poll deployment status until Ready (max 10 minutes)
5. If deployment fails: read logs, fix, re-deploy (max 3 attempts)

Append to issue: "Ship stage complete. Deployment: [URL]."

### Stage 8: WATCH — Monitor

1. Wait 60 seconds for deployment to stabilize
2. Navigate to the feature page in production with browser MCP
3. Screenshot and verify the page renders correctly
4. Check console for JS errors, network for failed requests
5. If errors found: diagnose, fix, re-deploy (delegate back to Stage 7)
6. If clean: comment the evidence and move the issue to review — do NOT close it

Hand to acceptance:

```bash
gh issue comment <number> --repo <repo> --body "Feature shipped and verified.

**Stages completed**: idea → spec → schema → code → wire → check → ship → watch
**Files created**: <list>
**Deployment**: <production URL>
**Verified**: <screenshot confirmation>"
gh issue edit <number> --repo <repo> --add-label "status:review"
```

The department lead's accept loop (`.claude/scripts/accept.mjs`) closes it and credits the `for:` login; a 48h challenge window stays open for the lead.

### Error Recovery

If any stage fails after max retries:

1. Append failure report to the issue
2. Label the issue with `pipeline:blocked` and the failing stage name
3. Report to the human: which stage failed, what the error was, what was tried
4. Do NOT continue to subsequent stages

### Product Context

Product scope is data-driven — resolve it from `.claude/memory/repositories.json`:

1. Look up the product id under `repositories.products`.
2. If it has a `local` path, read `<local>/CLAUDE.md` and use the matching product agent (hogwarts → multi-tenant/subdomain patterns, souq → multi-vendor marketplace, mkan → rental marketplace, shifa → medical platform).
3. If `status: "planned"` (no repo yet — e.g. sijillee, moallimee), there is no codebase to touch: run the idea/spec stages against the kun repo, note the pending repo in the issue, and stop before schema.

Adding a future product = one entry in `repositories.json`; this command needs no edits.

### Exit Gate

Feature is live in production, verified visually, issue at `status:review` with the evidence comment (the accept loop closes it).
