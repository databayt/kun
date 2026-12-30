# Kun — Project Configuration

> Project-level overrides for the kun engine. User defaults live in `~/.claude/CLAUDE.md`
> (Preferences, Component Hierarchy, Reference Codebase, Keyword Vocabulary).

## The Drive

**Cash flow first. Break-even or bust.** This drive governs every decision and settles every argument — without it, we're gone, and so is the engine. When two options tie on the canon, the one closer to revenue wins. Metric: `docs/NORTH-STAR.md` (active paying schools); enforcement: the captain's argument protocol.

## Preferences

- **Model**: Opus 5.5 (`claude-opus-5-5`, what the `opus` alias resolves to) — session default since 2026-09-26. Fallbacks and agent tiers live only in `.claude/engine.json`; never restate them here
- **Billing**: Claude Max $100/mo, subscription-only — no paid usage credits, no API-key spend beyond the plan's included API credits (scrape readers $10 + the mkan /find agent $15, nmbd terminal $10, Sajiyah chat $10, each hard-capped in code — D-20261021, D-20261021-included-api-credits-for-find, D-20261212-nmbd-terminal-cloud-agent-capped, D-20261230-sajiyah-chat-claude); team images through OpenRouter $25 a month (D-20261226-openrouter-image-cap); any other change requires `/decide` + Abdout approval; check `/usage` weekly
- **Package Manager**: pnpm
- **Stack**: Next.js 16 · React 19 · Prisma 6–7 · TypeScript 5.9–6 · Tailwind CSS 4 · shadcn/ui (versions + security floor: `docs/STACK.md`)
- **Languages**: Arabic (RTL default) · English (LTR)
- **Commit footer**: the harness-supplied attribution (it names the model actually running) — never hardcode a model name

> Project rules: `.claude/rules/engine-parity.md` (auto-loads, path-scoped). Cross-repo rules ship from
> `.claude/rules-global/` (the `*.md` rules and the path-scoped domain folders) to `~/.claude/rules/` via setup.sh — loaded once at user level, never duplicated project-side.

## Agents — the four lanes

- **`c` Claude Code** (primary, `claude --dangerously-skip-permissions`) — default for everything: features, architecture, multi-step work, anything risky.
- **`a` Antigravity** (secondary, `agy`, Gemini Flash) — fallback when Claude Code is unavailable + the off-pool cheap lane for easy one-file tasks; shares this config via the `~/.gemini/` bridge (`content/docs/antigravity.mdx`).
- **`o` opencode** (tertiary) — bypass is config-level: `"permission": "allow"` in `~/.config/opencode/opencode.json` (no flag exists).
- **`h` Hermes** (optional) — a chat-app gateway (Slack wired), NOT a coding CLI (`content/docs/hermes.mdx`).

## Pipeline — idea → production

```
IDEA → SPEC (human gate) → [PLAN → TASKS] → SCHEMA → CODE → WIRE → CHECK → SHIP → WATCH
```

`/feature <name> [product]` chains every stage; each is also a standalone skill with its own exit gate (see the skill's `SKILL.md`). Product scope resolves from `.claude/memory/repositories.json`. Deeper gates: **`/handover <url|block>`** (niche-keyword UI verification) · **`/qa <block>`** (autonomous detect→verify→fix→one signoff issue) · **`/release <block>`** (one spell: handover→check→ship→watch→close issue; main + clean tree).

## Vocabulary — keywords routed to skills, agents, MCP

<!-- BEGIN vocabulary (generated) -->

Every skill routes by its own description. The keywords below have NO skill of their own — route them to the agent/MCP/rule named by their school. Full registry: `.claude/vocabulary.json` (edit, then `node .claude/scripts/vocab.mjs`).

**The Pipeline** — idea to production in one word: `ready`
**Charm Work** — everyday practical magic: `push`
**Transfiguration** — creating something from nothing: `component`, `page`, `api`, `migration`
**Ancient Runes** — the foundational frameworks: `nextjs`, `react`, `typescript`, `prisma`, `tailwind`, `rust`, `tauri`, `machine`
**Conjuration** — summoning ui elements: `table`, `header`, `menu`, `form`, `modal`, `card`, `sidebar`, `footer`, `hero`, `navbar`
**The Dark Arts of Features** — n.e.w.t.-level system enchantments: `auth`, `dashboard`, `landing`, `checkout`, `settings`, `admin`, `onboarding`
**Animation Charms** — giving life to stillness: `animation`, `transition`, `gesture`, `scroll`
**Defense Against the Dark Arts** — protection from bugs and entropy: `e2e`, `coverage`, `review`, `audit`, `constitution`, `accessibility`, `optimize`
**Reparo** — the mending spells: `error`, `scan`, `lint`, `format`, `type-check`
**Quill Charms** — the spells of documentation: `readme`, `api-docs`, `storybook`, `changelog`
**Geminio** — duplication and summoning: `copy`, `fork`, `extend`, `upstream`
**Summoning Charms** — portals to external realms: `github`, `figma`, `linear`, `slack`, `notion`, `sentry`, `stripe`, `vercel`, `analytics`, `neon`
**Divination** — seeing ahead: `story`, `loop`, `goal`, `schedule`, `workflow`
**Advanced Spellwork** — performance magic: `parallelize`, `waterfall`, `bundle`, `lazy`, `suspense`, `memo`, `server-component`, `streaming`, `barrel`, `dedup`
**Portkeys** — teleportation to other repos: `from codebase`, `from shadcn`, `from radix`, `like hogwarts`, `like souq`, `like mkan`, `like shifa`, `like sijillee`, `like moallimee`
**The Unforgivable Commands** — forbidden by the engine: `rm -rf *`, `prisma migrate reset`, `prisma db push --accept-data-loss`, `DROP TABLE`, `git push --force main`
**The Auror Office** — one keyword, one quality dimension: `see`, `flow`, `debug`, `responsive`, `lang`, `fast`, `guard`, `architecture`, `structure`, `design`, `stack`, `trace`, `efficient`, `mirror`, `diff`
**The Ministry of Magic** — operations and intelligence: `conventions`, `patterns`, `drift`, `dispatch`, `aware`
**The Pensieve** — judgment and conversion: `contract`, `transcribe`, `agreement`, `adjudicate`, `textbook bench`, `textbook status`, `textbook loop`, `land the twin`, `تحويل الكتب`, `media`, `filmcraft`, `rough cut`, `captions`, `title card`, `motion graphic`, `مونتاج`, `قص الفيديو`, `ترجمة الفيديو`
**The Portrait Gallery** — the media studio: `hero image`, `og image`, `banner`, `mockup`, `lifestyle`, `split-screen`, `reel`, `infographic`, `testimonial`, `showroom`
**The Owlery** — lead acquisition and outreach: `scrap`, `contact gap`, `leads`, `prospect`, `enrich`, `outreach`, `pipeline health`, `scrap facebook`, `scrap whatsapp`, `scrap for hogwarts`, `scrap for mkan`, `scrap tiktok`, `scrap facebook for mkan`, `tiktok homes`, `اسحب`, `جمع بيانات`, `عملاء محتملين`, `apply`, `وظائف`
**The Floo Network** — conversation to conversion: `qualify`, `segment`, `nurture`, `follow up`, `stalled`, `chatbot`, `قمع`, `تأهيل`, `متابعة`
<!-- END vocabulary (generated) -->

**Quality dimensions** route through `.claude/agents/quality.md`; `/handover` orchestrates all of them on a URL or block.
**Decisions/CEO** (passive — no slash): `canon` + any leadership/strategy decision (`hiring`, `pricing`, `positioning`, `strategy`, `prioritize`, `fundraise`, `runway`, `customer development`, "should we build…", "what do I do about…") → consult `docs/CANON.md`, surface the book + one operating move grounded in principle `#N`
**Blocks** (passive, per-repo): every feature block in a repo's `.claude/blocks.json` is a keyword → follow the **block protocol** rule (`.claude/rules-global/block-protocol.md`).

## Behavior

Abdout prompts in natural language — he won't type slash commands. Pick the keywords out of the prose and activate the right config automatically; passive activation is the engine's job, not his. Each skill's `when_to_use` frontmatter carries its triggers — trust it.

When you see a keyword:

1. **Pipeline stage or tool verb** → invoke the matching skill
2. **Vocabulary keyword** → activate the right agent + MCP
3. **`from <repo>` / `like <product>`** → reference patterns from the named source
4. **Business/leadership/strategy decision** (natural conversation, _no slash_) → consult `docs/CANON.md`; surface the relevant book + one operating move, grounded in principle `#N`. Don't wait for `/canon`. Keep it brief — one book, one move — and skip trivial or purely-technical choices.

**Dispatch — one door, four beats** (`dispatch`; full map: `content/docs/interconnection.mdx`): read live state from `~/.claude/state/aware.md` before asking; take the place from the `<kun-route>` hint; pick the lane from `engine.json → lanes` (plan and judge on Opus in the main loop; build → sonnet build agents with a written brief, then review the diff — rule `delegation.md` · lookup → Explore, haiku · low · crm → lead/funnel agents against Twenty · fan-out → a Workflow · long or recurring → a loop through `kun-claude.sh`); "sync self" turns what the runs showed into fixes.

Bug fixes → `/report`. New features → `/feature <name>`. Components → `/atom`, `/block`, `/template`.
Pre-demo quality pass → `/handover <block>`. Autonomous QA + human-signoff issue → `/qa <block>` (passive: saying **"qa admission"** in prose activates it). **Send to client (one spell) → `/release <block>`.**

## Lookups

- **Skill spec**: `.claude/skills/<name>/SKILL.md` (project) or `~/.claude/skills/<name>/SKILL.md` (user) — commands are retired, skills carry the verbs
- **Agent detail**: `.claude/agents/<name>.md` (project) or `~/.claude/agents/<name>.md` (user)
- **Keyword registry**: `.claude/vocabulary.json` → `node .claude/scripts/vocab.mjs`
- **Pattern card**: `.claude/patterns/cards/<keyword>.md`
- **MCP servers**: live registrations are in `~/.claude.json` (`claude mcp list`) — `.claude/mcp.json` is kun's catalog, which setup.sh registers from; `~/.claude/mcp.json` is never read
- **Engine truth**: `.claude/engine.json` (model, counts, sync stamps) — `/health` flags drift

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
