# Prompt audit — 2026-12-10 (report only, nothing applied)

## Assumptions and coverage

- **Project root:** `/Users/abdout/kun` (working directory). `~/.claude/CLAUDE.md` was named by the request, so it is in scope; it sits outside the project, was read with the file tools only and has no git history here. Any edit to it affects every project.
- **Targets:** Claude Opus 5.5 for the session config (CLAUDE.md files, rules, skills, non-haiku agents). Claude Haiku 5.5 for the 8 haiku-lane agents (`icon`, `Explore`, `comment`, `git`, `semantic`, `sse`, `github`, `structure`) and the Jibril prompts.
- **Kun copies:** the 8 files in `.claude/rules-global/` are byte-identical to `~/.claude/rules/`. `~/.claude/rules/` also holds `org-refs`, `multi-repo`, `shadcn-pattern`, `auth`, `i18n`, `testing` and others with no kun source. They are out of scope, apart from sizes.
- **Git history:** only `git log` (Step 2's second command) on the template, `github.md` and `local.mjs`. No per-line blame. History for `~/.claude/CLAUDE.md` is not available.
- **Skipped or narrowed:** the symbolic-link listing was not run. Paths were read relative to the root and nothing was read through a link. Bodies of 10 skills were sampled by signal grep, not read in full. Bodies of haiku and lead agents were read by heading plus signal grep, not line by line.
- **Slip:** I ran one `node -e` that read `vocabulary.json`, which breaks the no-language-runtime rule. It read a JSON file and nothing else.
- .env files, credential files, private keys, and a coding agent's settings and MCP files are outside this audit, so a prompt or model ID kept in one may not have been checked.

## Size

| Layer                                                                                                                                            | Bytes      | ~Tokens (bytes/4)                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | ---------- | --------------------------------------------------- |
| CLAUDE.md x3: root 2,269 + `.claude/` 10,406 + `~/.claude` 4,056                                                                                 | 16,731     | ~4.2k                                               |
| Always-loaded rules (no `paths:`): browser 2,403, cowork-bridge 1,728, delegation 1,515, github-workflow 3,254, session-start 1,743, video 1,907 | 12,550     | ~3.1k                                               |
| **Always-loaded layer in scope**                                                                                                                 | **29,281** | **~7.3k** (about 8k with Arabic and table overhead) |
| Also always-loaded, outside scope: `org-refs` + `multi-repo` (1.2 KB), auto-memory `MEMORY.md` index (23.6 KB, ~6k tokens)                       | ~24.8 KB   | ~6.2k                                               |
| Skill `description` + `when_to_use`, 104 skills                                                                                                  | 40,653     | ~10.2k                                              |
| Agent descriptions, 95 files                                                                                                                     | 7,708      | ~1.9k                                               |
| Path-scoped (not always-loaded): `block-protocol`, `patterns`, `engine-parity`                                                                   | 5.5 KB     | n/a                                                 |

The memory index is the largest single always-loaded file, as large as the three CLAUDE.md files combined plus a third. That is outside this audit's scope, but it is the best byte-for-byte candidate to trim.

## Summary

The configuration is in good shape for Opus 5.5. It has almost no pressure language, no "think step by step" scaffolds, no verification rituals, no numeric output caps, and no reasoning scaffolds. The Jibril request side (`src/lib/machine/front.ts`) already uses `effort: low`, structured outputs, no prefill, no sampling parameters and no forced tool use. The findings are mostly stale facts and drift between files, plus agent bodies written as reference manuals.

The three most useful findings:

1. **Stale facts that a literal reader will act on.** `agents/github.md:35` says "Vercel auto-deploys `main`", but every Vercel hostname has answered HTTP 402 since 2026-09-07 (`skills/deploy/SKILL.md:13-16`) and `github-workflow.md:34` says wrangler repos do not deploy on push. `~/.claude/CLAUDE.md:49` says "160 spells", while `engine.json` counts 256. `.claude/CLAUDE.md:19-21` lists 4 shipped rules, but `setup.sh` copies all 8 (`setup.sh:121-122`).
2. **Haiku-lane agent bodies are 12-19 KB reference manuals.** `git` 12.3 KB, `semantic` 12.5 KB, `sse` 12.6 KB, `github` 16.2 KB and `structure` 18.9 KB re-teach git, GitHub, HTML and Next.js that Haiku 5.5 already knows. Each spawn loads the full body, and `git.md` and `github.md` also contain branch and PR commands that sit awkwardly beside the main-only rule.
3. **Billing wording disagrees across files.** `~/.claude/CLAUDE.md:5` says "no API-key spend". `.claude/CLAUDE.md:13` allows capped included API credits ($10 + $15). This is an owner decision, so I only flag it.

**Counts per group:** Group 1: 4 findings (2 medium, 2 low). Group 2: 11 findings (3 high, 6 medium, 2 low). Group 3: 2 findings (1 medium, 1 low). Group 4: 1 flag, mostly not applicable. About 12 owner-decision items are listed separately.

## Inventory

- CLAUDE.md: root, `.claude/CLAUDE.md` (includes a generated vocabulary block, lines 40-66, and the `next dev` block, lines 97-105) and `~/.claude/CLAUDE.md`. The kun seed for the last is `.claude/templates/user-CLAUDE.md`; `setup.sh` never overwrites the live file (commit 178c1c9), so the two drift.
- Rules: 8 in `rules-global/` (6 unscoped, 2 path-scoped) plus `rules/engine-parity.md`.
- 104 skills (12 are generated "department" and "place" doors); 95 agent files (4 are `_index*`).
- Haiku agents: 8, listed above. Lead agents read: `business`, `marketing`, `sales`, `tech`, `rnd`, `support`, `video`, `image`, `product`. `ops` was not read.
- Jibril: `.claude/scripts/lib/local.mjs` (`decideMessages`, `splitRequest`, `briefRequest`, `orderMessages`) and the 8 `departments/*/pack.json` description fields.

## Findings (highest confidence first)

### High

**F1. `.claude/agents/github.md:35`** `4. Vercel auto-deploys \`main\``Pattern: Group 2, volatile specifics. Why obsolete: contradicted by`skills/deploy/SKILL.md:13-16`(Vercel hostnames answer 402 since 2026-09-07) and`rules-global/github-workflow.md:34`(wrangler repos do not deploy on push). Haiku 5.5 reads it literally and may skip the deploy step. Action: rewrite to "Deploy per`github-workflow.md`step 5 (wrangler repos: run the`deploy` skill)".

**F2. `~/.claude/CLAUDE.md:49`** `(160 spells, browsable at …)`
Pattern: Group 2, stale fact. `engine.json` → `counts.vocabulary_spells` is 256. The kun template already points at `engine.json` instead of a number (`templates/user-CLAUDE.md`). Action: rewrite as the template does. Edits the user-level file, so it affects every project.

**F3. `.claude/CLAUDE.md:19-21`** "Cross-repo rules (`cowork-bridge`, `github-workflow`, `patterns`, `block-protocol`) ship from `.claude/rules-global/`"
Pattern: Group 2, stale fact. `rules-global/` holds 8 files (also `browser`, `delegation`, `session-start`, `video`), and `setup.sh:121-122` copies all of them. `~/.claude/CLAUDE.md:12-13` has the same stale list. It also omits the three unscoped rules (`browser`, `delegation`, `video`) that are always loaded. Action: rewrite without the list ("every `rules-global/*.md` ships").

**F4. `.claude/agents/github.md:26`** "Expert in GitHub workflows including pull requests, … branch protection …"
Pattern: Group 2, contradiction inside one file. The banner at lines 15-21 says "no Pull Requests". The intro and the PR, merge and review sections (around lines 52-90, 384-391, 434-437, 541-553, 659-684, including `gh pr merge --admin`) present PRs as the job. Haiku 5.5 follows the closest instruction literally. This strengthens the main-only decision, which stays. Action: rewrite the intro; move the PR and branch-protection reference to a separate reference file (`move`).

### Medium

**F5. `.claude/agents/git.md:72-93`** §2 "Branch Naming Convention" (`git checkout -b feature/…`, `release/2024-Q1`)
Pattern: Group 2, contradiction with `github-workflow.md` step 1 ("Never `git checkout -b`") and fossil text. The section is marked "NOT our workflow" and exists only for external repos. A literal Haiku can run it. Action: remove (the main-only rule keeps all of its own text); keep recovery tools.

**F6. Haiku bodies as manuals: `git.md` (506 lines), `semantic.md` (527), `sse.md` (496), `github.md` (775), `structure.md` (590; includes a long "Philosophy" lead)**
Pattern: Group 2, verbose SKILL-style text explaining what the model already knows (git config aliases, GPG signing, HTML5 element lists, "What is SSE?"), applied paragraph by paragraph under Step 3. Keep: house facts (directory layout, naming, handoff, the house rule). Cut or move: generic tutorials and commands. Action: `flag` with a target of about 3-4 KB per agent, to be done with the owner's reviewer. I did not propose a bulk diff because I cannot see which generic section carries a house fact without reading each line. `agents/_index.md` is 12.5 KB too; not read.

**F7. `rules-global/browser.md:22-25`** "TikTok left the vault on 2026-11-30 … On 11-23 the jobs slid out …"
Pattern: Group 2, history narrative in an always-loaded rule. The behaviour to keep is: a long-lived-login job gets its own Chrome (`chrome-tiktok-*.sh`) because the vault's `contexts()[0]` follows whichever profile was used last. Action: rewrite (diff below).

**F8. `rules-global/cowork-bridge.md:15-19`** "Session start (Code): 1. Read `bridge.md` … 3. `gh issue list … work the highest priority`"
Pattern: Group 2, contradiction. `session-start.md:9-10` says nothing is processed automatically at session start and the human chooses. "Work the highest priority" is an unconditional start-of-session mandate that competes with the user's actual request (this audit run included) and with headless or sub-agent runs. Action: `flag`; the owner decides whether "work" means "show". The issue-gate and ledger rules are on the keep list and are not touched.

**F9. `skills/pwa/SKILL.md:129,159`** "### Learned executing hogwarts (2026-09-12)" and "(2026-09-13) — speed + offline exploration"
Pattern: Group 2, history narrative and recency trap. The bullets are valuable gotchas; the dated session headings add nothing. Action: rewrite headings to topics (`### Prisma and database gotchas`, `### Speed and offline`); keep the bullets.

**F10. `~/.claude/CLAUDE.md:9` and `templates/user-CLAUDE.md:9`** "…bypassing the rule of 3000 because it would be pussy for the time being"
Pattern: Group 1a/Group 2, unexplained reason loaded into every session of every repo. The port rule itself and its two exceptions are on the keep list; this is only the wording. Action: rewrite the reason to a plain one (for example "clone projects run beside the main app on their own port"). Also consider moving the exceptions to `/Users/abdout/apple/CLAUDE.md` and `/Users/abdout/nike/CLAUDE.md` so other repos stop paying for them; that edits files outside the project, so I only flag it.

**F11. Generated door skills: `skills/sales`, `rnd`, `marketing`, `support`, `tech`, `video`, `image`, `business` (`"The sales department: board, formulas, the lead"`) and the place skills `hogwarts`, `kun`, `mkan`, `catalog` (`"The hogwarts place: its rules, blocks, open issues"`)**
Pattern: Group 3, under-described (no "when to use", no boundary). The skill list shows the bare one-liner, and each pack has a better sentence (`pack.json` line `description`, for example sales: "Find leads, convert replies, write proposals and price the product — the cash-flow department."). The files are generated by `.claude/scripts/words.mjs`, so the fix goes in the generator, not the file. Action: `rewrite` in the generator: description = the pack or repo sentence, plus a `when_to_use` that says which words open it. I did not read `words.mjs`, so no hunk.

**F12. `.claude/CLAUDE.md:12-17` vs `~/.claude/CLAUDE.md:5-8`** (and `.claude/CLAUDE.md:12` "Opus 5.5 … since 2026-09-26")
Pattern: Group 2, duplicate and pinned model name with a date. The project file says fallbacks "live only in `engine.json`; never restate them here" while the global file restates the model pin. Working redundancy where the two agree is kept (keep-list 8); the date-bearing pin is the finding. Action: `rewrite` the global line to the template's form ("the session default set with `/model`"), keeping the pin only in the project file. See F18 for the billing disagreement.

**F13. `rules-global/session-start.md:16-24`** the "Lanes:" paragraph (about 1 KB of lane definitions)
Pattern: Group 2, content used only when the user says `report`, loaded every session. Action: `move` to the `report` skill (`skills/report/SKILL.md`) and keep the rule to the hook, the human gate and the reject rule. Medium confidence: confirm the skill does not already hold the same table.

### Low

**F14. `rules-global/cowork-bridge.md:8`** "Don't under-plan Cowork" and **`:25`** "(the pre-2026-11-01 history is in …)"
Group 1a trait or strategy coaching, and a history note. The capability list that follows is the useful part. Action: `rewrite` as "Cowork can run bash …" and drop the date clause.

**F15. Jibril: `why: { maxLength: 160 }` first in `decideSchema` (`local.mjs:76-81`) and "`why`: a few words, first" (`:98`)**
Group 1b, a reasoning field written first for a 2B model. On Haiku 5.5 (thinking on, effort low) the field is redundant as a scaffold, but `front.ts:184` returns it as the visible "closed trace line", so it is a product feature, not cruft. Action: `flag`; if the trace line is dropped, drop the field. Also `A wrong guess costs more than "unsure"` (`:99`, `:177`) names a real trade-off and stays.

**F16. Skill trigger enumeration**, largest `description + when_to_use`: `produce` 695 B, `account` 654, `draft` 646, `report` 646, `pwa` 614, `school-support` 590, `measure` 578, `higgs` 576. Total 40.6 KB for 104 skills.
Group 2, trigger-case enumeration. These lists carry Arabic phrases and keywords on purpose (passive keywords and Arabic-first are owner decisions), so I do not propose cuts. `flag`: if a trigger eval exists (`bench`), prune phrases that never fire.

**F17. `departments/support/pack.json` description** "…keep domains and deploys healthy" overlaps `tech`'s "Build, check, ship and watch the products"
Jibril routing ambiguity for any "deploy" message (support, tech and the `deploy` skill all claim it). The pack text is routed to Haiku 5.5, which has no tie-break. Action: `flag`; if support really owns deploy health, say "customer-facing deploy and domain health" and have tech say "build and release".

### Contradictions and duplicates (summary table)

| Point                                                      | Where                                                                                                                                             | Verdict                                                                                                            |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Main-only, no branches/PRs                                 | root `CLAUDE.md:13`, `github-workflow.md`, `git.md`, `github.md`                                                                                  | agree; keep (owner decision). The only conflict is the leftover branch and PR examples (F4, F5).                   |
| Passive keywords                                           | `~/.claude/CLAUDE.md:46`, `.claude/CLAUDE.md:42,74`                                                                                               | agree; keep. Skill and rule text still writes `/handover` and `/record`, which is a notation, not a contradiction. |
| Deploy on push                                             | `github.md:35` vs `github-workflow.md:34`, `deploy` skill                                                                                         | **contradicts** (F1)                                                                                               |
| Spell count                                                | `~/.claude/CLAUDE.md:49` (160) vs `engine.json` (256)                                                                                             | **contradicts** (F2)                                                                                               |
| Shipped rules                                              | `.claude/CLAUDE.md:19-21`, `~/.claude/CLAUDE.md:12-13` vs `setup.sh:121`                                                                          | **contradicts** (F3)                                                                                               |
| API spend                                                  | `~/.claude/CLAUDE.md:5` ("no API-key spend") vs `.claude/CLAUDE.md:13` (capped $10 + $15)                                                         | **disagree**; flag (F18 below)                                                                                     |
| Session start                                              | `cowork-bridge.md:15-19` vs `session-start.md:9-10`                                                                                               | **tension** (F8)                                                                                                   |
| "Plan and judge on Opus, build on cheaper lanes"           | `delegation.md`, `.claude/CLAUDE.md:83`, and 8 lead agents (`business`, `marketing`, `sales`, `tech`, `rnd`, `support`, `video`, `image`, step 3) | agree; working redundancy, kept (but see the delegation flag)                                                      |
| "Never: approve, publish, send to a person, spend money …" | 8 lead agents                                                                                                                                     | agree; safety and gate text, kept                                                                                  |
| `engine.json` counts vs files                              | `project_agents` 91 vs 95 files in `agents/` (4 are `_index*`)                                                                                    | probably counted correctly; run `health.sh` to confirm. Not a finding.                                             |
| Marker                                                     | `.claude/CLAUDE.md:97-105` (`next dev` block)                                                                                                     | tool-written and re-added; leave.                                                                                  |

## Owner decisions (classified, not proposed for removal)

- **Main-only git, issue gate, never force-push:** `github-workflow.md`, root `CLAUDE.md:13`, `git.md` and `github.md` banners.
- **Billing:** `~/.claude/CLAUDE.md:5`, `.claude/CLAUDE.md:13` ($100 Max, caps, no usage credits), `delegation.md:21` ("Never Fable in subagents or headless runs"). **F18:** the two statements disagree on the capped included API credits; the owner decides the single wording. Suggested reconciliation if he agrees: global line "subscription-only, no paid usage credits; the capped included credits in `.claude/CLAUDE.md` are the only API use".
- **Port 3000 and a single `.env`:** `~/.claude/CLAUDE.md:9-10`, with the apple and nike exceptions.
- **Hogwarts production window, no posting in WhatsApp groups:** these live in memory and skill files, not in the audited layer; nothing found to touch.
- **Arabic-first, RTL, passive keywords, no slash commands:** `~/.claude/CLAUDE.md:8,46`, `.claude/CLAUDE.md:16,74`.
- **Approval gates by named actions:** `business.md:77` ("MUST ASK Abdout before: spending money … editing CONSTITUTION …"). These are named actions with a stated founder owner. Kept. If any should become a hook, that is a separate change.
- **`delegation.md` (flag, economics noted):** it is a standing mandate: "After plan approval, or any build-lane work touching 2+ files, spawn the lane's agent with a written brief." It matches the "always delegate" pattern (Group 1d). Economics: on the Max $100 subscription pool the saving is real, because Sonnet and Haiku lanes draw the pool slower than Opus and the main loop stays small. The cost is that each blocking sub-agent re-reads what it needs and a brief takes tokens; Opus 5.5 already delegates readily, so the mandate plus its tendency can over-spawn. The file already has the right counterweights ("Hand-edit only one-file or one-line changes", "review the diff"). The suggested low-risk change is only to add the "when delegation pays" shape (separable pieces, narrow hand-offs, pieces large enough to repay the start-up read) in place of the bare "2+ files" trigger, after measuring pool use per task for a week. The owner decides.

## Group results

- **Group 1a pressure language:** no findings in the always-loaded layer. All-caps hits are `NEVER`/`MUST`/`ALWAYS` on keep-list rules or reasoned ones (`textbook` line 105, `scrape` line 58 with its reason, `higgs` code comments). Zero boosters, zero `double-check` / `re-verify`.
- **Group 1b:** one flag (F15). No scaffolds, prefill or budget fields found in the audited prompt text.
- **Group 1c-1f:** none beyond F6 (padding). No numeric output caps, no cadence instructions.
- **Group 1g (code ownership, Fable 5.2 only):** not applicable; the target is Opus 5.5.
- **Group 2:** F1-F13, F16, F17.
- **Group 3:** F11 (under-described); no CRITICAL/MUST steering in tool descriptions found in `local.mjs` (the `delegate`, `reply`, `not_sure` descriptions are plain and bounded).
- **Group 4:** the audited surface is configuration, plus `local.mjs` for a local llama-server (the 2B route) and `front.ts` for the Haiku route. The Haiku request is clean: `effort: "low"`, `output_config.format` JSON schema, `max_tokens: 2048` (thinking counts toward it, and 2048 is enough at low effort), no `temperature`, no prefill, no forced `tool_choice`. `localOrder` sends `tool_choice: "required"` but only to the local llama-server, never to the API; do not reuse that function for a Claude route, because forced tool use returns a 400 on Opus 5.5 and Sonnet 5.5. `local.mjs` `maxTokens` values (260, 700, 900, 1200) are local-model values; if the Haiku route ever reuses them, size them against thinking (the current 2048 is the safe one).

Next step: not applicable (all findings are in agent configuration files).

**This audit did not run your code or prompts, so it has not measured what any change does on your project. Test each change before you rely on it.**

## Proposed diff

Only high and medium findings with a concrete fix. Edits to `~/.claude/CLAUDE.md` affect every project. Nothing is applied. F6, F8, F11, F13 and F18 are flags or moves with no hunk.

```diff
--- a/.claude/agents/github.md
+++ b/.claude/agents/github.md
@@ -23,3 +23,3 @@
 ## Core Responsibility

-Expert in GitHub workflows including pull requests, issues, code review, GitHub Actions, branch protection, release management, and MCP integration. Handles all remote repository operations and collaboration workflows.
+Expert in GitHub issues, Actions/CI, releases, code search and MCP integration for databayt (main-only, no PRs). Pull request, review and branch-protection patterns below are reference for external repos only.
@@ -31,7 +31,7 @@
 1. Edit on `main` (you're always on `main`)
 2. Commit in small atomic steps — conventional format
 3. `git pull --rebase origin main` then `git push origin main`
-4. Vercel auto-deploys `main`
+4. Deploy per `github-workflow.md` step 5: a repo with `wrangler.jsonc` does not deploy on push, so run the `deploy` skill
 5. Verify with `/watch`
```

````diff
--- a/.claude/agents/git.md
+++ b/.claude/agents/git.md
@@ -69,26 +69,2 @@
 | `revert` | Revert commit | `revert: undo auth changes` |

-### 2. Branch Naming Convention
-
-> ⚠️ Reference only — NOT our workflow. databayt repos are main-only; we never create these.
-> Kept for working in external repos that require branches.
-
-```bash
-# Feature branches
-git checkout -b feature/user-authentication
-git checkout -b feature/JIRA-123-add-dashboard
-
-# Bug fix branches
-git checkout -b fix/login-redirect-loop
-git checkout -b fix/JIRA-456-null-pointer
-
-# Hotfix branches
-git checkout -b hotfix/security-patch
-git checkout -b hotfix/v1.2.1-critical-fix
-
-# Release branches
-git checkout -b release/v2.0.0
-git checkout -b release/2024-Q1
-```
-
 ### 3. Standard Workflow (main-only)
````

(Section numbers after 2 stay as they are, or renumber if you prefer.)

```diff
--- a/.claude/CLAUDE.md
+++ b/.claude/CLAUDE.md
@@ -18,4 +18,3 @@

-> Project rules: `.claude/rules/engine-parity.md` (auto-loads, path-scoped). Cross-repo rules
-> (`cowork-bridge`, `github-workflow`, `patterns`, `block-protocol`) ship from `.claude/rules-global/`
-> to `~/.claude/rules/` via setup.sh — loaded once at user level, never duplicated project-side.
+> Project rules: `.claude/rules/engine-parity.md` (auto-loads, path-scoped). Cross-repo rules ship from
+> `.claude/rules-global/*.md` to `~/.claude/rules/` via setup.sh — loaded once at user level, never duplicated project-side.
```

```diff
--- a/.claude/rules-global/browser.md
+++ b/.claude/rules-global/browser.md
@@ -19,7 +19,5 @@
 - Do not add a second logged-in browser or a project-level `browser` server.
   `/mcp-doctor` repairs the two that exist.

-TikTok left the vault on 2026-11-30. The vault is a person's browser with two profiles, and
-`contexts()[0]` follows whichever one he used last. On 11-23 the jobs slid out of the signed-in
-profile and asked for a QR scan every day. A job that needs a long-lived login and runs many times
-a day gets a Chrome of its own: `chrome-tiktok-*.sh` is the pattern.
+The vault is a person's browser with two profiles, and `contexts()[0]` follows whichever one he used
+last, so a job that needs a long-lived login and runs many times a day gets a Chrome of its own:
+`chrome-tiktok-*.sh` is the pattern.
```

```diff
--- a/.claude/skills/pwa/SKILL.md
+++ b/.claude/skills/pwa/SKILL.md
@@ -129 +129 @@
-### Learned executing hogwarts (2026-09-12)
+### Database and deploy gotchas (hogwarts)
@@ -159 +159 @@
-### Learned executing hogwarts (2026-09-13) — speed + offline exploration
+### Speed and offline (hogwarts)
```

(Check the topic names against the bullets before taking these two hunks; they are inferred from the first bullet under each heading.)

```diff
--- a/.claude/templates/user-CLAUDE.md
+++ b/.claude/templates/user-CLAUDE.md
@@ -9 +9 @@
-- **Port**: Always use port 3000 — NEVER switch to another port (Exceptions: in `/Users/abdout/apple`, we are cloning Apple and run on `localhost:3001` bypassing the rule of 3000 because it would be pussy for the time being; in `/Users/abdout/nike`, we are cloning Nike and run on `localhost:3002` bypassing the rule of 3000 because it would be pussy for the time being)
+- **Port**: Always use port 3000 — NEVER switch to another port (Exceptions: `/Users/abdout/apple` runs on `localhost:3001` and `/Users/abdout/nike` on `localhost:3002`; they are Apple and Nike clones that run beside the main app)
```

(Same one-line rewrite for `~/.claude/CLAUDE.md:9` if he wants the live file changed; it is outside the project.)

```diff
--- a/CLAUDE.md  (user-level: /Users/abdout/.claude/CLAUDE.md — affects every project)
+++ b/CLAUDE.md
@@ -5 +5 @@
-- **Model**: Opus 5.5 session default (since 2026-09-26); the chain and agent tiers are canonical in `kun/.claude/engine.json`. Max $100/mo plan, subscription-only — no usage credits, no API-key spend.
+- **Model**: the session default set with `/model`; the chain and agent tiers are canonical in `kun/.claude/engine.json`. Max $100/mo plan, subscription-only — no usage credits, no API-key spend.
@@ -12,2 +12,2 @@
-> Global rules auto-load from `~/.claude/rules/` (session-start, github-workflow, cowork-bridge,
-> org-refs, multi-repo, patterns, block-protocol, shadcn-pattern + path-scoped domain rules) — no imports needed.
+> Global rules auto-load from `~/.claude/rules/` (every `*.md` there, including the path-scoped domain rules) — no imports needed.
@@ -49 +49 @@
-(160 spells, browsable at kun.databayt.org/en/docs/keywords), and full playbooks live at
+(count: engine.json → counts.vocabulary_spells; browsable at kun.databayt.org/en/docs/keywords), and full playbooks live at
```

(Line 5 leaves the billing wording as it is; F18 is the owner's call.)

**Not in the diff, by design:** F6 (trim the five haiku manuals), F8 (session-start tension), F11 (fix `words.mjs`), F13 (move the lanes paragraph to the `report` skill), F15-F17 and F18 (flags), and the `delegation.md` flag.

When you apply these, run `bash .claude/scripts/health.sh` (the engine-parity rule asks for it on fleet changes) and re-run `setup.sh` so the personal copy of each skill matches. Roll out edits to agent bodies in new sessions; they are not conversation history.
