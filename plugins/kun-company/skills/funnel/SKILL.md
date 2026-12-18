---
name: funnel
description: Conversation to conversion — gates, segments, assets, the stall clock
when_to_use: "Converting a lead that already replied — gate state, segmentation, value before payment, the stall clock, the follow-up drain. Triggers on: funnel, qualify, segment, nurture, follow up, stalled, chatbot, قمع, تأهيل, متابعة. NOT /scrape (finding them), /draft (brand copy), /approve (a social post), /qa (a block)."
argument-hint: "[qualify|segment|nurture|follow-up|stalled|chatbot] [for <product>] [--apply]"
lane: crm
effort: medium
---

# Funnel — the conversion runbook

**The measured truth this runbook exists to enforce: nothing here has ever converted.**
0 active paying schools against a Q3 2026 target of 1 — but as of 2026-08-22 the lane measures
instead of remembers: `pnpm crm:funnel-gates` (hogwarts) counted **377 reachable, unmessaged
schools (222 verified-mobile · 155 email)**, the chatbot captures (v1), the outreach workflow is
**ACTIVE**, and its cards land in private **#hogwarts-funnel** (`C0BRXUREB8W`). Conversion rates
are still zero and saying so is the point.

Three facts govern the design, and none of them are opinions:

- **The chatbot captures — identifiers, not yet sessions.** `sendMessage` (Groq, bilingual, on
  the SaaS site and every tenant site) is rate-limited and persists typed emails/phones as
  Prospects, Arabic-Indic digits normalized, `saasMarketing` mode only. Transcripts still are
  not persisted — `FunnelSession` remains design, not schema.
- **The inbound plumbing has its first callers.** `scripts/funnel/apply-inbox.ts` turns a WARM
  drag into `Prospect` capture + `promoteToLead()`; the saas-marketing form actions
  (`requestDemo`, `startFreeTrial`, `captureLead`) still await UI wiring.
- **The funnel logic is deterministic; the LLM is asynchronous.** Which question comes next, which
  segment you land in, which asset you get, when a touch fires — scripted, **zero tokens**. Groq
  answers free-form messages (already live, a different budget line) — or, once enabled, Claude Haiku
  on the plan's included API credits under a hard $20/month cap (D-20261021-included-api-credits-for-hogwarts-chatbot).
  Personalized follow-up copy is batch-drafted on the Max pool via the launchd drain. **Never a per-lead
  Anthropic call** — a chat answer is not lead work.

Numbers and hard rules: `.claude/agents/funnel.md`. Acquisition — everything before the first
reply — belongs to `.claude/agents/lead.md` and `/scrape`. **kun holds no funnel code.**

## State — built vs not, so nothing is claimed twice

**Live and proven:** the inbound receiver (`POST /api/webhooks/twenty` → verify → parse → one
`TwentyInboundEvent` row, applying nothing) · `promoteToLead()` · `School.trialEndsAt` · the
12-stage ladder + 16 funnel fields live in Twenty · mkan's two-way sync · **the outreach
workflow, ACTIVE** ("School shortlisted → outreach", deployed + tested entirely over the API —
sequence and traps in `hogwarts/scripts/crm/workflow-spec.ts`; cards land in #hogwarts-funnel) ·
**the roll scripts** (`hogwarts/scripts/funnel/{gates,tick,apply-inbox}.ts` — census + artifact,
ramped roll, WARM-drag applier) · **chatbot capture v1 + rate limit** (identifiers → Prospect,
saasMarketing only) · **waves** (2026-09-28: `tick --wave=<id>` required on `--apply`, variants
in `scripts/funnel/templates/variants.json`, per-wave ledger in `.data/waves/`, `next-wave` prints
the tick lines) · **the read-back loop, ARMED** (launchd `com.databayt.funnel-loop`, 30 min,
read-only: hotmail replies → WARM, Resend delivery, prod chatbot → Twenty, daily gates, Friday
`learn --propose`) · **the chatbot sells the outreach offer** (Balqalam, 3-month trial copy under
the school's name, one contact ask gated in code; failures fall back to the ask).

**Missing:** the first real wave (378 reachable, 0 messaged at 2026-09-28) · touch 2+ (drain
and approve queue) · every URL in the value
registry · transcript persistence (capture keeps identifiers, not sessions) · `UPSTASH_*` in the
Vercel env (until then the chatbot throttle is per-invocation in prod).

**Two traps, measured:** never `prisma db push` against hogwarts production (no
`_prisma_migrations`; a `migrate diff` aimed at `prisma/schema.prisma` rather than the `prisma/`
folder falsely reports 719 dropped FKs and 328 dropped tables) — and Vercel runs `prisma generate`,
never `migrate deploy`, so schema reaches the database _before_ the code that expects it.

## Argument: $ARGUMENTS

| Argument        | Mode                                                               |
| --------------- | ------------------------------------------------------------------ |
| _(none)_        | **Gate report** — where every lead sits, and the biggest stall. §1 |
| `qualify`       | The gate spine: entry, the ONE question, the field, the asset. §2  |
| `segment`       | Compute a segment key and the routing it drives. §3                |
| `nurture`       | The value ladder — and which gate/segment pairs have no gift. §4   |
| `stalled`       | Who stopped, where, for how long; run the DORMANT sweep. §5        |
| `follow-up`     | The drain — due, drafted, awaiting approval. §6                    |
| `chatbot`       | Widget + WhatsApp surface: mount status, capture rate, parity. §7  |
| `for <product>` | Resolve scope. Default hogwarts. §0                                |
| `--apply`       | Write. Absent = dry run. Always dry-run first.                     |

## §0 — Scope and access

Product from `.claude/memory/repositories.json`. Default **hogwarts**. **`mkan` is a different
funnel**: free to hosts, so no sale. Its lead is the property **host**, its ladder ends at a LIVE
listing, and after that it is a permanent loop — finish the listing, send guides as gaps appear,
answer support, ask for feedback, and keep availability true. Unconfirmed availability flips a
listing to busy, because a guest who books an occupied unit does not come back.

```bash
export TWENTY_API_URL=http://localhost:3100          # NEVER 3000 — that is hogwarts' dev server
node ~/kun/.claude/scripts/keychain.mjs env --ref databayt-twenty/<product>=TWENTY_API_KEY -- <command>   # every system; the key never shows
```

**hogwarts Postgres is the source of truth for gate state. Twenty is a mirrored Kanban.** A card
dragged by a human is advisory: the `opportunity.updated` webhook records it and opens a review
task; it never silently writes back. One writer, one truth.

## §1 — No argument: the gate report

The ladder is the **union of the enums that already exist** — no fourth vocabulary:

| Gate          | `Prospect.status`                     | `Lead.status` | Twenty `stage`   | live (08-22) |
| ------------- | ------------------------------------- | ------------- | ---------------- | ------------ |
| COLD          | `new` `enriched` `queued` `contacted` | —             | `COLD`           | 3,795        |
| PROSPECT      | `queued`                              | —             | `PROSPECT`       | 21           |
| SHORTLISTED   | `queued`                              | —             | `SHORTLISTED` ➕ | 0            |
| CONTACTED     | `contacted`                           | —             | `CONTACTED` ➕   | 0            |
| **WARM**      | `replied`                             | `NEW`         | `WARM`           | 0            |
| **DISCOVERY** | `promoted`                            | `QUALIFIED`   | `DISCOVERY`      | 0            |
| **DEMO**      | `promoted`                            | `PROPOSAL`    | `DEMO`           | 0            |
| **TRIAL**     | `promoted`                            | `NEGOTIATION` | `TRIAL`          | 0            |
| **PILOT**     | `promoted`                            | `NEGOTIATION` | `PILOT`          | 1            |
| **PAID**      | `promoted`                            | `CLOSED_WON`  | `PAID`           | 0            |
| DORMANT       | `dead` + tag `dormant:<gate>`         | `ARCHIVED`    | `DORMANT` ➕     | —            |
| LOST          | `dead`                                | `CLOSED_LOST` | `LOST`           | 77           |

**Measured 2026-08-18: this ladder was already there.** `company.stage` carried nine options and
five of them held zero rows — someone built the ladder and never populated it. So the funnel adopts
it and adds only what was genuinely missing: `DORMANT` (08-18), then `SHORTLISTED` + `CONTACTED`
(08-19, the outreach roll) — **12 options live**. No parallel REPLIED/QUALIFIED/CUSTOMER set: WARM
_is_ replied, DISCOVERY _is_ qualified, PAID _is_ customer. Ownership split: the
`funnel-gates.json` artifact carries all 12; this lane reports WARM+; SHORTLISTED/CONTACTED are
the outreach report's numbers. Counts are re-measured by `pnpm crm:funnel-gates`, never remembered
from this table.

The existing split of **TRIAL** (self-serve sandbox) from **PILOT** (the committed free 3-month
engagement) is better than a merged stage, and the GTM needs both. **COLD and PROSPECT are
`/scrape`'s; the funnel starts at WARM** — at a reply.

Report the count at each gate **and name the biggest stall**. A gate report that lists counts without
naming the next move is how "send more messages" wins by default.

## §2 — `qualify`: the gate spine

Every gate declares six things, and a gate missing any of them is broken:
**entry condition → the ONE question → the field it writes → the value asset → the stall timer →
the next gate.** One question per gate. The seven facts a hogwarts invoice requires — authority,
student count, country, curriculum, current system, term start, a reachable channel — are exactly
the questions asked, and nothing else is.

**Segmentation is never a gate.** It is a pure function of fields already collected, recomputed on
every read, so it cannot stall and cannot disagree with itself between the web and WhatsApp lanes.

## §3 — `segment`: the customer department

hogwarts key `<authority>-<band>-<rail>-<term>`; mkan `<units>-<readiness>-<wave>-<responsiveness>`.
Written to `tags[]` as `seg:<key>` so Prisma and Twenty both filter on it. hogwarts routes **owner ·
cadence speed · value asset · price path**. **mkan is free — there is no price path**; its key
routes which guide to send, how fast to run, whether a human calls, and whether a silent listing
flips to busy.

Bands are not arbitrary: **100** is the free-tier ceiling in `pricing/config.ts`, **20** is the
`minimumMonthly 30 ÷ $1.50` floor, **1000** is where enterprise is offered. Rail sets the channel —
`sd` → WhatsApp first; `gulf`/`eg` → **email first**, because 119 of 176 contactables carry an email
and only 45 are mobile. A landline in a WhatsApp campaign is a silent non-delivery that reads as
disinterest.

## §4 — `nurture`: give before asking

**Every touch carries a new asset. If a segment has no unsent asset left, the touch does not fire —
it opens a human task instead.** That one rule is what stops a cadence becoming "just checking in."

Assets are produced by `/carousel`, `/draft` and `/higgs`, pushed to the CDN, and referenced **by
URL** — never generated at runtime. That is what holds the per-lead cost at zero. The strongest give
in either product is already built and costs nothing marginal: hogwarts' **sandbox carrying the
school's own name**, and mkan's **pre-built listing plus a single-use `HostClaimToken`**.

Report every `(gate, segment)` pair that resolves to no asset. Each one is a question with no gift
that gets asked anyway.

## §5 — `stalled`: who stopped

Four touches, then **DORMANT** — never infinite. DORMANT is `ARCHIVED` plus
`nextFollowUpAt = now + 90d`; at +90d the lead re-enters **at the gate it stalled at**, touch 1, with
one asset it has never received. A reply at any time resumes it. Nothing is ever deleted — a deleted
row is an outreach history nobody can audit.

## §6 — `follow-up`: the drain

The clock is **launchd on the Mac + a Vercel cron**, never a Twenty `CRON` workflow: Twenty is down
whenever the Mac sleeps, has **no automatic retries**, and fails rather than queues past **5,000
runs/hour**. A cadence that silently loses every overnight window looks exactly like disinterest.

```
tick        → rows past their stall timer            [0 tokens]
touch 1–2   → existing templates, send unattended
touch 3+    → FunnelDraftRequest (pending)
drain       → claude -p on the Max pool, ONE session per tick, answers written
              through FILES not argv (multi-line Arabic breaks argv)
human gate  → approve now | schedule | dismiss       ← required for drafted touches
dispatch    → Evolution WhatsApp | Resend email | human task
```

**Stop on reply, instantly** — freeze the cadence, advance the gate if the reply parses as the
current gate's answer, hand to a human. A reply is a gate transition, not just a stop.

Templated touches send unattended; **drafted touches always need a human yes.** Smartness arrives
exactly where the template failed, which is exactly where a person should look.

## §7 — `chatbot`: the capture surface

Both surfaces write through **one** server action so a lead that starts on WhatsApp and finishes on
the site is one record. The join key is a `FunnelSession` cookie until an identifier arrives, then
the synthetic namespace that already exists: `inbound:<email>` for web, `inbound:wa:<e164>` for
WhatsApp. On a second identifier, merge **fill-empty-never-replace-populated**, keep the older row,
never delete.

Capture is a _parallel_ deterministic action, never inside the LLM call — so a capture failure
cannot block a reply, and a reply cannot fabricate a gate transition. Check EN/AR dictionary parity
and that **Arabic-Indic digits normalize**; a naive regex silently drops every Sudanese number.

**v1 shipped 2026-08-22** (`hogwarts/src/components/chatbot/capture.ts` + the rate limiter in
`actions.ts`): identifiers typed into the widget persist as Prospects (`inbound:<email>` /
`inbound:wa:<e164>`), `saasMarketing` mode only — a tenant school's parents are not our pipeline.
Sessions/transcripts and the `FunnelSession` cookie remain unbuilt; the WhatsApp surface remains
unwired.

## Deterministic fan-out

`Workflow({ name: "funnel", args: { product: "hogwarts", stages: ["gates","segment","ladder","stall"] } })`.
Dry-run by default and **`drain` is excluded by default** — it sends messages to real strangers, so
it must be a deliberate act someone typed.

## Ledger (databayt/kun#214)

Per outreach batch (a follow-up drain, a nurture round, a stalled sweep), open or find one issue:
`--key funnel-<verb>-<product>-<yyyymmdd>`, `--dept sales`, `--type chore`, `--rate 1`, `--for <kun login>`. The body is
the receipt: counts per gate, who moved (CRM links, not names), the drafts' paths. Raw replies and contact details never
go on a public repo.

```bash
node ~/kun/scripts/issues/ensure.mjs --repo <repo> --title "<title>" --type <type> --dept <dept> \
  --priority P2 --rate <n> --for <kun login> --key <key> --body-file - --json <<'EOF'
<what was done, links, artifact paths>
EOF
```

## Exit gate

- Gate counts are measured, not remembered; `UNMEASURED` when there is nothing to measure.
- The recommendation names **a gate and a stall count**.
- Any write ran dry first, then `--apply` twice with an identical count.
- No drafted touch was sent without a recorded human yes.
- Whatever was dropped is in `.claude/logs/funnel-runs.log`.

## Not this skill

`/scrape` = finding them, everything before the first reply · `/draft` = brand social copy ·
`/approve` + `/publish` = a social post · `/qa` = a feature block · `/proposal` + `/pricing` = the
`sales` agent's close.
