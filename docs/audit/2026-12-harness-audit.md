# Harness audit, 2026-12-10 (report only; nothing edited, committed or deployed)

## Scope and assumptions

- Projects: `/Users/abdout/kun` (working directory) and `/Users/abdout/machine` (named by the request, a project of its own). Files read: kun `src/lib/machine/front.ts` (+ `front.test.ts` for context only), `.claude/scripts/lib/local.mjs`, `.claude/scripts/gabriel.mjs`, `.claude/scripts/resolve.mjs` (the `--hook` part), `.claude/hooks/{block-context,route-guard,session-start-reports,session-aware,session-engine-context,session-media-stale,issue-gate,delegate-nudge}.sh`, `scripts/issues/gate.mjs` (denial text), `.claude/engine.json` lanes (a data file, no secrets); machine `src/components/{front,gate,chat,driver,gabriel}/` (mainly `driver/{quick,args,config}.rs`, `chat/{clean,pick,extras}.rs`, `front/{mod.rs,stage.rs}`, `gate/enhance.rs`, `gabriel/{run,validation}.rs`). Files outside those were neither read nor searched.
- Targets (from the request): Haiku 5.5 for the front layer, `driver/quick.rs` and `chat/clean.rs`; Opus 5.5 for the main chat and gabriel's judge/work lanes; lane models (Sonnet 5.5 build, Haiku 5.5 lookup) from `engine.json -> lanes`. Per-model facts come from `shared/model-migration.md` (Opus 5.5, Haiku 5.5 sections). Alias resolution (`opus` -> 5.5, `sonnet` -> 5.5, `haiku` -> 5.5) was assumed, not verified; Claude Code's own settings were not read.
- Only the Claude routes were audited. `local.mjs` also serves a loopback llama-server (the 2B): its `temperature: 0, seed: 7` (`local.mjs:40`) is for that server only and is not a Claude request; it would 400 on Haiku 5.5 if that call were ever pointed at Claude (it is not).
- Git history was available for both projects (git 2.50.1; the safety checks passed). Logs: none are kept in either repo; the front route logs counts to Worker observability (not in the repo). No saved transcripts were read, so there is no transcript evidence. `prompt-audit` covers the prompt text and was not run here; items 8 and 9 are handed to it.
- Env, credential and key files, coding agents' settings files and MCP server entries were not audited, and any search match in them was discarded, so check any setting or model ID kept only there.
- Not run: any project code, tests, evals or the model. Nothing here is measured.

## What matters most

1. **`chat/clean.rs` runs dictation cleanup as a full Claude Code session** (tools, user/project settings, hooks, every MCP server, a saved session) inside a 10 s budget, although `driver/quick.rs` exists for exactly this one-small-question case (no tools, no settings, no MCP, no session) and is already used by `chat/suggest.rs`. Every failure or timeout returns `None` silently, so the owner would see "raw text stands", never why.
2. **The H1 specialist row matches the 8-department design behind Jibril/gabriel (a `flag`, not a rewrite).** Evidence below; the permission-boundary parts of it must stay.
3. **No setting is rejected by the targets.** The front route is already shaped for Haiku 5.5. What is missing is measurement: effort per lane, run caps the model is never shown, and `max_tokens: 2048` with thinking on.

## Inventory (one line per component)

- Front route: `front.ts` single Haiku 5.5 call, `output_config.format` json_schema, `effort: "low"`, `max_tokens` 2048, 20 s timeout, no retries, DB spend cap ($9.5 of the $10 backstop), 200 calls/login/day, redact + `findSecrets`, refusal and max_tokens -> `bad_reply`.
- Prompts: `local.mjs` `decideMessages`, `splitRequest`, `briefRequest` (+ `checkDecision/Split/Brief`), shared with the 2B and the bench.
- Machine front: `front/mod.rs` 12 s limit, list/route/kind/lane/step validation; `front/choice.ts` 3 s hedge; `front/stage.rs` apply rules.
- Gate: `gate/enhance.rs` builds the playbook prompt for the main chat (ends "Restate this as the formula, then execute.").
- Main chat launcher: `driver/args.rs` argv, `--model/--effort/--add-dir/--settings/--mcp-config/--agent` allow-list, Fable refusal, `DEFAULT_TIMEOUT_SECS` 30 min; `chat/pick.rs` picks; `chat/extras.rs` add-dir and settings.
- Small calls: `driver/quick.rs` (haiku, effort low, plan mode, no tools); `chat/clean.rs` (haiku, effort low, 10 s, full run).
- Gabriel: `runTask` (`--max-turns 40`, 30 min, permission-mode auto, run contract appended), `decompose` (judge lane, `--max-turns 3`, 300 s, JSON-in-prose parser), queue/plan/accept machinery; Fable/Mythos refused in code.
- Hooks: `block-context.sh` -> `resolve.mjs --hook` (injects `<block-protocol>` and `<kun-route>`), `route-guard.sh` (Fable deny, default model fill), `issue-gate.sh` -> `gate.mjs`, SessionStart: `session-start-reports.sh`, `session-aware.sh`, `session-engine-context.sh`, `session-media-stale.sh`; Stop: `delegate-nudge.sh` (user-facing message only).

## Findings (by confidence)

### Medium

**1. `chat/clean.rs:81-104`: full agent run for a one-shot text fix.** Pattern: H1 "every tool loaded in every session / large context pre-fetched". Assumption: the small call needs the normal chat run. Why obsolete: `build_job` (`chat/running.rs:59`) sets no tool, settings or session limits and no `KUN_HEADLESS` (the hooks' silence switch is set only by `kun-claude.sh`; no `KUN_HEADLESS` in machine), so the run starts SessionStart hooks (`session-start-reports.sh` does a `gh search`), the `UserPromptSubmit` router, MCP connections and writes a session, then must finish in `CLEAN_SECS` = 10 (twice: `job.timeout_secs` and `tokio::time::timeout`). Tuned for: unknown - lookup skipped (file history shows only 2026-12-09 refactors; `quick.rs` came later, 2026-12-08 `a0e18df`). Class 1. Action: `rewrite` to `driver::quick::ask`. Behavioral. Measure: success rate and p90 duration of `voice_clean` before/after; count timeouts as "timed out", not as "raw text stands". Keeps the private-department check, `clean_guard`, and the cancel channel. Tag: none.

**2. `kun/.claude/hooks/session-media-stale.sh:18`: `python3 -` run from the project directory.** Pattern: H4 start-code hygiene (not model-dependent). A repo that contains `json.py` or `os.py` gets that code executed at every session start (cwd is first on `sys.path` for stdin scripts), and the hook runs in every databayt clone and any other repo that has `~/media/manifest.json` entries. Tuned for: 2026-08-08 (`a310746`, record staleness hook); no failure recorded. Class 4 (safety of start code). Action: `rewrite` to `python3 -I -`. Mechanical.

**3. `flag` (owner decision): specialist split by kind of request with a router behind Jibril/gabriel.** Pattern: H1 "specialist sub-agents split by team, product, ... kind of request, with a router/intent classifier choosing among them". Matches:
 - Router: `front.ts:60-65` (`FRONT_DEPT_ORDER`, 8 departments) + `local.mjs:83-98` (`decideMessages`: `kind delegate -> dept`); `front/mod.rs:37` `DEPARTMENTS`; `resolve.mjs:~633` emits `dept X -> skill X · lead X`; `gabriel.mjs` `decomposePrompt/decompose` assigns each step a dept, sub, formula, lane (Opus judge call, `--max-turns 3`) while Haiku `split` does the same job first and the planner only re-validates (`gabriel/run.rs` `dry_plan`): two decomposers for one ask.
 - Specialists: `.claude/agents/` (95 files) = 8 department leads (`business, sales, support, marketing, video, image, tech, rnd`) + 24 generated sub-agents (`leads, outreach, chat, deals, payments, jobs, desk, incidents, ...`; commit `d6378b1` 2026-12-10, "every sub-department gets a sub-agent", Refs #323). `leads.md` is a scope index: formulas + `skill /scrape` + `agent lead` + constraints copied from the pack, "send anything else back to the sales lead". Each department pack (`departments/*/pack.json`) already lists `subs[].items` as skills and agents, so the procedure already exists as skills.
 - Chain: gate (rules) -> Haiku decide/split -> gabriel plan -> lead agent -> sub-agent, each re-reading context.
 - Owner's own memory note (unverified here): "0/1,028 calls to the 9 leadership agents" (feedback_agents_earn_dispatch).
 Exemptions that apply and must not be folded: `departments/*/pack.json` `data: private` (sales) is a data-class boundary (also used by `clean_allowed`), the sub-agents' "never approve / publish / spend / message" and "client data never goes free" are permission boundaries (keep list 2), and lane routing to a cheaper model (`lanes`) is not this pattern. Proposed first step (not a rewrite): an end-to-end eval over the chains that run in production, then fold one sub-agent per finding into a skill the lead calls (most-used first); keep the sub-agent if it scores worse. No hunk.

**4. `measure` (owner decision): delegation mandates re-asserted every turn.** Pattern: H2 Delegation. `resolve.mjs` `ROUTE_DIRECTIVE` ("plan here, implement through a sonnet build agent ... then review the diff", "hand the reads to the Explore agent"), `delegate-nudge.sh`, `route-guard.sh` default-model fill. Tuned for: Opus 5 era ("Opus plans, lanes build", `rules/delegation.md`); the Opus 5.5 section is silent on delegation, so no direction is inferred. The cost reason (Sonnet is half Opus's price) is the org's, and the Fable and billing guards in `route-guard.sh:25-29` are kept. Metric: spawns per task and cost per completed task on 20-30 fixed tasks, with and without the `build` directive.

**5. `measure`: effort per lane was not swept for Opus 5.5 / Sonnet 5.5 / Haiku 5.5.** Pattern: H3 effort. `engine.json` lanes: judge `opus·high`, captain `opus·xhigh`, work `opus·medium`, build `sonnet·medium`, research `sonnet·low`, lookup/mechanical `haiku·low`; front and `quick.rs`/`clean.rs` all `low`. Opus 5.5's default is `medium` and its levels are not 1:1 with Opus 5 (`high`/`xhigh` think more per turn); Haiku 5.5 at `low` in long agent prompts skips searches or stops early. Provenance: unknown - no sweep or date recorded in the lanes comment (2026-11-14 routing table). No new values given. Metric: cost per completed task per lane, per-message effort (beta) if levels vary inside a chat.

**6. `measure`: run caps and timeouts the model never sees.** Pattern: H3 cap row. `gabriel.mjs` `runTask` (`--max-turns 40`, 30 min via `engine.json -> queue`), `decompose` (`--max-turns 3`, 300 s), `driver/config.rs:3` 30 min per job, `clean.rs:21` 10 s, `front.ts:46` 20 s (kept, see below). `contract()` (`gabriel.mjs:~160`) tells the run "before you end (done, blocked, or out of budget)" without giving the number. Test: show the turn and minute budget in the contract and compare capped-run share and result completeness. Record a cut run as "capped", not failed (the ledger already has `stopped at the budget`; machine's `clean` returns `None` for every case). No hunk (class 3).

**7. `measure`: `FRONT_MAX_TOKENS = 2048` (`front.ts:45`).** Thinking counts toward `max_tokens` on Haiku 5.5 (adaptive, on by default, `effort: low`). A `split` of 8 steps plus thinking can hit it; `max_tokens` already maps to `bad_reply` and the log carries `stop` and token counts. Count `stop: "max_tokens"` per op from Worker logs. Provenance: `dd77c54` 2026-12-07, written for Haiku 5.5 itself; no measurement recorded. No new value.

### Low (all `flag` or `measure`, no hunk)

**8. Reasoning scaffolds shared with the 2B** (`local.mjs:90-96`): `why` is the first schema key and prompt line ("a few words, first"), and "A wrong guess costs more than unsure". Written for a small local model; Haiku 5.5 has adaptive thinking. The prompts are the bench-scored ones and are imported on purpose (`front.ts:3-5`), so removing `why` needs a Haiku-only variant scored on the bench first. `why` is returned to the client (`front.ts:184`), so check its use before cutting. Also `gate/enhance.rs:9` "Restate this as the formula, then execute." and the "ask if it matters, never guess" lines (`enhance.rs:41`): a restate step on Opus 5.5; hand to `prompt-audit`.

**9. `gabriel.mjs` `parseSteps` (~line 657) and `decomposePrompt`**: "Reply with JSON only ... no code fence" + a parser that digs JSON out of prose/fences, on the Opus judge lane. The Haiku route already uses `output_config.format`. If `claude -p` in this install takes a JSON-schema flag, use it (unverified), then drop the parser. Keep `validateSteps` (deterministic checks).

**10. `block-protocol` re-injected on every prompt that names a block** (`resolve.mjs:468-484`, ~170 tokens per block per prompt, no per-session dedupe visible; at most 3 blocks). It is org process (rule `block-protocol.md`), and the headless switch already silences it. Measure: the share of turns where the second copy changed anything. Hook text is user-turn context, not a tool result.

**11. `driver/quick.rs:15`: `--permission-mode plan` together with `--tools ""`.** With no tools plan mode has nothing to restrict and may add its own reminder tokens. Measure tokens with and without; keep if any doubt (permission gates stay).

**12. `session-start-reports.sh:51`: `gh` failure exits silently**, and the rule says "no output means no open reports", so an offline start looks the same as an empty queue. Documented design; consider one short line on failure.

**13. `engine.json` `autoCompactWindow: 100000` on `mechanical` and `lookup` (Haiku lanes).** It is below the API default trigger (150K) but sits exactly on Haiku 5.5's price break (prompts over 100K are billed at $0.50/$2.50 instead of $0.10/$0.50), and it is a Claude Code window setting, not an API trigger. H4 gives no new value where larger prompts cost more per token: keep.

## Checked, no finding

- `front.ts` request: no `temperature/top_p/top_k`, prefill, forced `tool_choice`, `budget_tokens` or `disabled`; thinking unset; `output_config` shape current; `refusal` and `max_tokens` handled before reading content; text blocks read by type; no `fallbacks` (none exists for Haiku 5.5). Prices in `PRICE` match the Haiku 5.5 ≤100K rate card; `estimateMicro` uses the write rate for all input, a safe ceiling. `apiSchema` integer->enum workaround and `LENGTH_SLACK` were set on observed Haiku output (same commit, comments cite counts).
- Denial wording: `route-guard.sh:26` says what was blocked and why and names allowed lanes (a written policy: `engine.json` lanes, rule `delegation.md`); `issue-gate.sh`/`gate.mjs:114,177` say what is missing and give the exact `ensure.mjs` command, mention no approver. Neither widens the denial. No change.
- No history edits (`system`/`tools` are fixed per request), no compaction code, no shown token countdowns, no tool-result reminders. SDK is `@anthropic-ai/sdk` 0.68 (`front.ts:352` cast for `output_config`): works, types only.
- `session-start-reports.sh`, `session-aware.sh`, `session-engine-context.sh`: read-only, safe to repeat on resume. (The matcher in settings was not read.)

## Keep list (owner decision; do not remove)

Main-only git and the issue gate (`issue-gate.sh`, `gate.mjs`, `github-workflow.md`); billing caps ($10 front cap = `FRONT_CAP_MAX_USD` 9.5 + Console backstop, daily 200, no Fable/Mythos in subagents or headless: `route-guard.sh`, `gabriel.mjs:183,784`, `args.rs:9-14,31-37`, `pick.rs`); the code gate and redact/secret checks (`front.ts` `defaultScrub`, `gate/redact.rs`, `front/mod.rs:211`); reply validation in `front/mod.rs` (`decision_of`, `steps_of`, `SERVER_REASONS`) and `clean_guard`; the 3 s hedge (`front/choice.ts:75`) and the 12 s / 20 s limits (no measured reason to change); department `data: private` classes and the sub-agents' never-approve/publish/spend/message lines.

## Counts

H1: 2 (findings 1, 3); H2: 3 (4, 8, 10); H3: 3 (5, 6, 7); H4: 4 (2, 9, 12, 13); keep-list `flag`: 1 (11). Total 13; Medium 7, Low 6; High 0. "Worth adding": none proposed (gabriel already writes a progress note as its report path; no elapsed-time clock is proposed because no latency target for a whole task is stated). Tags: Redundant review steps (none), Mis-calibrated sub-agents (3), No sense of time (6, partial).

## Verify (Step 7)

This audit did not run your code or prompts, so it has not measured what any change does on your project. Test each change before you rely on it. One finding at a time; for finding 1 start with 50 real dictations, compare cleaned text and timeouts; for 3 build the end-to-end eval first (`build-eval`); re-audit at every model release.

## Proposed diff

```diff
--- a/machine/src/components/chat/clean.rs
+++ b/machine/src/components/chat/clean.rs
@@ -1,15 +1,15 @@
 //! Fixing speech-recognition errors in a dictation.
 
 use tokio::sync::oneshot;
 
 use crate::{
     model::{Brain, ladder::rung_error_text},
-    driver::{self, DriverKind, Event, PermissionMode},
+    driver,
     pack::{self, DataClass},
     profile,
     settings,
 };
 
 use super::refine::refine_job_id;
-use super::running::{build_job, register};
+use super::running::register;
 use super::session::department_for;
@@ (the body of `clean`, after `let dept = department.clone();`)
-    let (cwd, words) = tokio::task::spawn_blocking(move || {
+    let words = tokio::task::spawn_blocking(move || {
         let kun = pack::kun_dir().ok()?;
         if !clean_allowed(pack::meta_in(&kun, &dept).ok()?.data, brain, "x") {
             return None;
         }
-        let cwd = if resolved.explicit {
-            pack::workspace(&resolved.profile).ok()?.dir
-        } else {
-            pack::workdir(&dept).ok()?
-        };
         let home = ...unchanged...;
         let vocab = crate::voice::hotwords::load_vocab(&home);
-        Some((cwd.display().to_string(), crate::voice::hotwords::hotword_list(&vocab, Some(&dept))))
+        Some(crate::voice::hotwords::hotword_list(&vocab, Some(&dept)))
     })
     .await
     .ok()??;
-    let extras = ["--model", "haiku", "--effort", "low"].map(str::to_owned).to_vec();
-    let mut job = build_job(&refine_job_id(), DriverKind::Claude, clean_prompt(text.trim(), &words), cwd, None, extras, Vec::new()).ok()?;
-    job.timeout_secs = Some(CLEAN_SECS);
-    job.permission_mode = PermissionMode::Plan;
-    let (tx, rx) = oneshot::channel();
-    let _registration = register(&job.job_id, tx).ok()?;
-    let (mut streamed, mut result, mut failed) = (String::new(), None, false);
-    let outcome = { ...emit closure, tokio::select! over driver::run and rx... };
-    if failed || !matches!(outcome, Some(Ok(Ok(())))) {
-        return None;
-    }
-    let answer = result.as_deref().filter(|r| !r.trim().is_empty()).unwrap_or(&streamed);
-    clean_guard(&text, answer)
+    // One small question: no tools, settings, hooks, MCP or saved session (driver/quick.rs). Behavioral: measure.
+    let job_id = refine_job_id();
+    let (tx, rx) = oneshot::channel();
+    let _registration = register(&job_id, tx).ok()?;
+    let ask = driver::quick::ask(
+        "haiku",
+        CLEAN_SYSTEM,
+        &clean_prompt(text.trim(), &words),
+        std::time::Duration::from_secs(u64::from(CLEAN_SECS)),
+    );
+    let answer = tokio::select! { a = ask => a?, _ = rx => return None };
+    clean_guard(&text, &answer)
 }
+
+/// The system prompt of the small question; the correction brief stays in `clean_prompt` (its tests are unchanged).
+const CLEAN_SYSTEM: &str = "You fix speech-recognition errors in dictated text and reply with the corrected text only.";
```
(`resolved` is still used by `department_for` above; `cwd`, `PermissionMode`, `Event` and `build_job` become unused. Hunk is behavioral; run the `chat` unit tests and 50 real dictations.)

```diff
--- a/kun/.claude/hooks/session-media-stale.sh
+++ b/kun/.claude/hooks/session-media-stale.sh
@@ -18 +18 @@
-MANIFEST="$MANIFEST" PROJ="$proj" python3 - <<'PY' 2>/dev/null
+MANIFEST="$MANIFEST" PROJ="$proj" python3 -I - <<'PY' 2>/dev/null
```
(mechanical; after editing the canonical copy run kun's setup.sh so `~/.claude/hooks/` gets it.)
