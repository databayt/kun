// GENERATED FILE — DO NOT EDIT.
// Source of truth: .claude/vocabulary.json
// Regenerate: node .claude/scripts/vocab.mjs   (health.sh flags drift)

// Types
export type OrderType =
  "familiar" | "portal" | "skill" | "hook" | "ward" | "memory";

export interface OrderItem {
  type: OrderType;
  name: string;
}

export interface Spell {
  name: string;
  effect: string;
  order: OrderItem[];
  steps: string[];
  connects: string[];
  depends: string[];
}

export interface School {
  id: string;
  number: string;
  name: string;
  subtitle: string;
  description: string;
  quote?: string;
  spells: Spell[];
}

export interface Workflow {
  id: string;
  name: string;
  description: string;
  steps: { keyword: string; action: string }[];
}

// Helper to reduce verbosity
const f = (name: string): OrderItem => ({ type: "familiar", name });
const p = (name: string): OrderItem => ({ type: "portal", name });
const s = (name: string): OrderItem => ({ type: "skill", name });
const h = (name: string): OrderItem => ({ type: "hook", name });
const w = (name: string): OrderItem => ({ type: "ward", name });
const m = (name: string): OrderItem => ({ type: "memory", name });

// ─── Schools ────────────────────────────────────────────────────────────────────

export const schools: School[] = [
  {
    id: "pipeline",
    number: "0",
    name: "The Pipeline",
    subtitle: "Idea to production in one word",
    description:
      "The most powerful magic in Kun. Each keyword is a complete pipeline stage. Chain them with `feature` to go from idea to customer's hands in minutes.",
    quote:
      "feature billing hogwarts — one line, eight stages, live in production.",
    spells: [
      {
        name: "feature",
        effect: "Chain all pipeline stages — idea to production",
        order: [
          f("orchestration"),
          f("architecture"),
          f("prisma"),
          f("nextjs"),
          f("react"),
          p("GitHub"),
          p("Vercel"),
          p("Neon"),
          p("Browser"),
          s("/feature"),
        ],
        steps: [
          "IDEA: Create structured GitHub issue with acceptance criteria",
          "SPEC: Data model sketch + file plan + refined criteria",
          "PAUSE: Human approves the spec",
          "PLAN: Architecture decisions — patterns, mirror target, tradeoffs",
          "TASKS: Dependency-ordered work list on the issue",
          "SCHEMA: Prisma model + migration + Zod validation",
          "CODE: Server actions with auth + validation + tenant isolation",
          "WIRE: Pages + forms + tables + i18n wired to actions",
          "CHECK: Type-check + build + visual verification",
          "SHIP: Commit + push + Vercel deploy",
          "WATCH: Post-deploy health check + issue closed",
        ],
        connects: [
          "idea",
          "spec",
          "plan",
          "tasks",
          "schema",
          "code",
          "wire",
          "check",
          "ship",
          "watch",
        ],
        depends: [],
      },
      {
        name: "idea",
        effect: "Capture a feature as a structured GitHub issue",
        order: [p("GitHub"), s("/idea")],
        steps: [
          "Parse feature name + optional product scope",
          "Deduplicate: check for existing issues",
          "Read product context: existing pages, models, components",
          "Generate structured body: user story, acceptance criteria, scope",
          "Create issue with type:feature label",
        ],
        connects: ["spec"],
        depends: [],
      },
      {
        name: "spec",
        effect:
          "Technical specification — data model, file plan, human approval",
        order: [f("architecture"), f("prisma"), p("GitHub"), s("/spec")],
        steps: [
          "Read the feature issue",
          "Survey codebase: schema, routes, components, product CLAUDE.md",
          "Design: Prisma model sketch, file plan, refined acceptance criteria",
          "Publish spec as comment on the issue",
          "PAUSE: Human approves before implementation begins",
        ],
        connects: ["idea", "schema"],
        depends: ["idea"],
      },
      {
        name: "plan",
        effect:
          "Architecture plan from the approved spec — patterns, tradeoffs, risks",
        order: [f("architecture"), p("GitHub"), s("/plan")],
        steps: [
          "Read the approved spec from the issue",
          "Choose patterns: mirror target, pattern cards, data flow",
          "Record architecture decisions + tradeoffs + risks",
          "Append the plan as a comment on the feature issue",
        ],
        connects: ["spec", "tasks"],
        depends: ["spec"],
      },
      {
        name: "tasks",
        effect: "Dependency-ordered task breakdown from the approved plan",
        order: [f("product"), p("GitHub"), s("/tasks")],
        steps: [
          "Read the plan from the issue",
          "Decompose into atomic, dependency-aware tasks",
          "Order by dependency; mark parallelizable work",
          "Publish the checklist on the issue",
        ],
        connects: ["plan", "schema"],
        depends: ["plan"],
      },
      {
        name: "schema",
        effect: "Prisma model + migration + Zod validation schemas",
        order: [f("prisma"), f("typescript"), p("Neon"), s("/schema")],
        steps: [
          "Read spec from issue comments",
          "Create Prisma model with relations and tenant isolation",
          "Run prisma migrate dev",
          "Run prisma generate",
          "Create Zod validation schemas + TypeScript types",
          "Verify: pnpm tsc --noEmit",
        ],
        connects: ["spec", "code"],
        depends: ["spec"],
      },
      {
        name: "ready",
        effect:
          "Pre-code readiness gate — validates spec, schema, and dependencies",
        order: [f("product"), f("architecture"), f("typescript")],
        steps: [
          "Check spec exists on issue with acceptance criteria",
          "Check schema is migrated and types compile",
          "Check dependencies are resolved (no blocking issues)",
          "Check Definition of Ready checklist is met",
          "Verdict: PASS / CONCERNS / FAIL with reasons",
        ],
        connects: ["schema", "code"],
        depends: ["schema"],
      },
      {
        name: "code",
        effect: "Server actions with auth + Zod validation + tenant scoping",
        order: [
          f("nextjs"),
          f("typescript"),
          f("prisma"),
          s("/code"),
          w("auth"),
        ],
        steps: [
          "Read schema and types from previous stage",
          "Create server actions: create, list, get, update, delete",
          "Each action: auth check → Zod validate → Prisma query → revalidate",
          "Create authorization rules (RBAC if product uses it)",
          "Verify: pnpm tsc --noEmit",
        ],
        connects: ["ready", "wire"],
        depends: ["ready"],
      },
      {
        name: "wire",
        effect: "Pages + forms + tables + i18n — the layer users see",
        order: [
          f("nextjs"),
          f("react"),
          f("shadcn"),
          f("tailwind"),
          p("shadcn"),
          s("/wire"),
          h("Auto-Format"),
        ],
        steps: [
          "Create page.tsx (mirror pattern: thin wrapper)",
          "Create content.tsx (server component, data fetching)",
          "Create form.tsx (client, React Hook Form + Zod + server actions)",
          "Create columns.tsx (table column definitions if list view)",
          "Add i18n dictionary keys (en + ar)",
          "Add navigation entry if needed",
          "Verify: pnpm build",
        ],
        connects: ["code", "check"],
        depends: ["code"],
      },
      {
        name: "check",
        effect: "Quality gate — type-check + build + visual verification",
        order: [f("build"), f("typescript"), p("Browser"), s("/check")],
        steps: [
          "pnpm tsc --noEmit (fix loop, max 5)",
          "pnpm build (fix loop, max 5)",
          "Navigate to page with browser → screenshot → verify renders",
          "Run existing tests if present",
          "Report: all gates green or list failures",
        ],
        connects: ["wire", "ship", "release"],
        depends: ["wire"],
      },
      {
        name: "ship",
        effect: "Commit + push + deploy to Vercel production + verify",
        order: [f("git"), f("deploy"), p("GitHub"), p("Vercel"), s("/ship")],
        steps: [
          "Stage and commit with conventional message + Closes #N",
          "Push to main",
          "Deploy: npx vercel --prod --yes",
          "Poll deployment status until Ready (max 10 min)",
          "If Error: fetch logs, diagnose, fix, redeploy (max 3)",
        ],
        connects: ["check", "watch", "release"],
        depends: ["check"],
      },
      {
        name: "watch",
        effect: "Post-deploy health check — confirm customer can use it",
        order: [f("deploy"), p("Vercel"), p("Browser"), s("/watch")],
        steps: [
          "Verify Vercel deployment status: Ready",
          "Navigate to production URL → screenshot",
          "Check console for JS errors",
          "Check network for failed requests",
          "Quick smoke test: click primary action, verify",
          "If clean: close feature issue with summary",
        ],
        connects: ["ship", "release"],
        depends: ["ship"],
      },
    ],
  },
  {
    id: "charm-work",
    number: "I",
    name: "Charm Work",
    subtitle: "Everyday practical magic",
    description:
      "The spells you cast most often. Reliable, essential, and dangerously easy to take for granted. Professor Flitwick would be proud.",
    quote:
      "dev is your Lumos — the first spell each morning. build is your Nox — the last before rest.",
    spells: [
      {
        name: "dev",
        effect: "Kill port 3000, start server, open Chrome",
        order: [s("/dev"), h("Port Guardian"), h("Chrome Opener")],
        steps: [
          "Hook kills port 3000 (lsof -ti:3000 | xargs kill -9)",
          "Chrome opens to localhost:3000",
          "pnpm dev starts Turbopack",
          "Hook confirms Chrome is watching",
        ],
        connects: ["build", "deploy"],
        depends: [],
      },
      {
        name: "build",
        effect: "Compile project, scan TypeScript errors, auto-repair",
        order: [
          f("build"),
          f("typescript"),
          s("/build"),
          h("Auto-Format"),
          w("deployment"),
        ],
        steps: [
          "pnpm tsc --noEmit (type check)",
          "If errors: analyze, auto-fix, re-check (up to 5 attempts)",
          "pnpm prisma generate",
          "pnpm lint (ESLint pass)",
          "pnpm build (production build)",
          "Post-build analysis: bundle size, warnings",
        ],
        connects: ["deploy", "fix", "check"],
        depends: [],
      },
      {
        name: "push",
        effect: "Stage changes, conventional commit, push to remote",
        order: [f("git"), f("github"), p("GitHub")],
        steps: [
          "git status — survey changes",
          "git add — stage worthy files",
          'git commit -m "type(scope): message"',
          "git push — dispatch to remote",
        ],
        connects: ["deploy", "quick"],
        depends: [],
      },
      {
        name: "quick",
        effect: "Fast commit and push — skip build validation",
        order: [f("git"), f("github"), p("GitHub"), s("/quick")],
        steps: [
          "Quick lint check",
          "Auto-fix trivial issues",
          "git add + commit (skip build)",
          "git push",
        ],
        connects: ["push", "deploy"],
        depends: [],
      },
      {
        name: "deploy",
        effect:
          "Production deploy, the whole cycle: gate, push main, env, schema gap, worktree build, smoke, deploy, Neon restore point, prod data steps, real login",
        order: [
          f("deploy"),
          f("build"),
          p("Cloudflare"),
          p("Neon"),
          s("/deploy"),
          w("deployment"),
        ],
        steps: [
          "ls wrangler.jsonc → Cloudflare lane (hogwarts, mkan); otherwise the legacy Vercel lane",
          "tsc with an 8 GB heap; kill next dev; commit tracked files; pull --rebase and push main",
          "vercel env pull /tmp/prod.env (env storage still works; deploys do not)",
          "prisma migrate diff against prod: added columns block, index drift is noted",
          "CF_SOURCE=worktree deploy-cloudflare.sh build → smoke (read the curl table) → deploy (note the version id)",
          "Neon restore point as a no_compute branch; at the free-tier limit delete the OLDEST branch and retry",
          "Run the seeds and scripts the deploy never runs against the prod DIRECT_URL",
          "Real login on the live hostname, then the memory line: Worker id, main sha, restore branch",
          "Prune restore-point-* branches older than 7 days",
        ],
        connects: ["build", "ship", "push", "cloudflare"],
        depends: ["build"],
      },
      {
        name: "release",
        effect: "Give away to client — one spell, four stages, durable record",
        order: [
          f("quality"),
          p("Browser"),
          p("Vercel"),
          p("GitHub"),
          s("/release"),
        ],
        steps: [
          "Pre-flight: clean tree + on main + up to date",
          "Stage 1: /handover <block> (5-pass Playwright QA, scoped)",
          "Stage 2: /check (typecheck + build + visual)",
          "Stage 3: /ship (vercel --prod with auto-fix)",
          "Stage 4: /watch <prod-url> (smoke test in production)",
          "Resolve issue from --issue flag, HEAD commit, or fuzzy title match",
          "Comment production URL + verdict on the issue; close it",
          "Optional --notify-slack <channel> via slack MCP",
        ],
        connects: ["handover", "check", "ship", "watch"],
        depends: [],
      },
      {
        name: "cloudflare",
        effect:
          "Deploy and inspect the Cloudflare Workers + Containers lane (hogwarts, mkan)",
        order: [
          f("cloudflare"),
          s("/cloudflare"),
          p("Cloudflare"),
          p("Neon"),
          w("deployment"),
        ],
        steps: [
          "Detect the platform — a repo with wrangler.jsonc deploys to Cloudflare, not Vercel",
          "Check the Prisma schema gap against prod before building; DDL is applied out-of-band",
          "scripts/deploy-cloudflare.sh <env> build, then smoke, then deploy",
          "Verify with the health endpoint and a real browser login, never on exit code alone",
          "A connection reset is usually the blocked regional IP range, not the app",
        ],
        connects: ["deploy", "ship", "watch", "build"],
        depends: ["wrangler.jsonc", "cf/", "scripts/deploy-cloudflare.sh"],
      },
    ],
  },
  {
    id: "transfiguration",
    number: "II",
    name: "Transfiguration",
    subtitle: "Creating something from nothing",
    description:
      "These spells conjure new files, components, and entire features into existence. From a single component to a full feature with database, API, and UI.",
    quote:
      "A poorly conceived block is like a half-transfigured hedgehog — functional but unsettling. Plan before you cast.",
    spells: [
      {
        name: "component",
        effect: "Conjure a new React component with proper structure",
        order: [
          f("react"),
          f("shadcn"),
          p("shadcn"),
          h("Auto-Format"),
          w("tailwind"),
        ],
        steps: [
          "Create component file",
          "Server Component by default",
          "Add 'use client' only if hooks needed",
        ],
        connects: ["atom", "page"],
        depends: [],
      },
      {
        name: "page",
        effect: "Create a new Next.js App Router page",
        order: [
          f("nextjs"),
          f("architecture"),
          f("structure"),
          h("Auto-Format"),
        ],
        steps: [
          "Create app/[lang]/.../<name>/page.tsx",
          "Create loading.tsx (loading state)",
          "Create components/platform/<name>/content.tsx (mirror pattern)",
          "Create components/platform/<name>/actions.ts (server actions)",
        ],
        connects: ["component", "api", "template"],
        depends: [],
      },
      {
        name: "api",
        effect: "Materialize a Server Action with validation",
        order: [
          f("nextjs"),
          f("typescript"),
          h("Auto-Format"),
          w("auth"),
          w("prisma"),
        ],
        steps: [
          '"use server" directive',
          "Auth check (getServerSession)",
          "Zod validation",
          "Prisma query with schoolId",
          "revalidatePath",
        ],
        connects: ["page", "prisma", "auth"],
        depends: ["prisma"],
      },
      {
        name: "atom",
        effect: "Fuse 2+ shadcn/ui primitives into a reusable component",
        order: [
          f("atom"),
          f("shadcn"),
          p("shadcn"),
          s("/atom"),
          h("Auto-Format"),
          w("tailwind"),
          m("atom.json"),
        ],
        steps: [
          "Check if atom exists in src/components/atom/",
          "Identify required shadcn/ui primitives (min 2)",
          "Create src/components/atom/{name}.tsx",
          "Apply design rules: single purpose, typed, className prop, RTL",
          "Register in src/registry/atoms-index.ts",
          "Generate MDX docs",
        ],
        connects: ["template", "component", "shadcn"],
        depends: ["shadcn"],
      },
      {
        name: "template",
        effect: "Assemble a complete page layout from established patterns",
        order: [
          f("template"),
          f("atom"),
          p("shadcn"),
          s("/template"),
          h("Auto-Format"),
          w("tailwind"),
          m("template.json"),
        ],
        steps: [
          "Check src/registry/default/templates/{name}/",
          "Identify category (hero, header, sidebar, footer, login, dashboard)",
          "Create page.tsx with naming {type}-{number}",
          "Register in src/registry/registry-templates.ts",
          "pnpm build:templates (rebuild registry)",
        ],
        connects: ["atom", "block", "page"],
        depends: ["atom"],
      },
      {
        name: "block",
        effect: "Full UI component with business logic, data fetching, state",
        order: [
          f("block"),
          f("atom"),
          f("prisma"),
          p("shadcn"),
          p("GitHub"),
          p("Neon"),
          s("/block"),
          h("Auto-Format"),
          w("prisma"),
          w("auth"),
          m("block.json"),
        ],
        steps: [
          "Identify source type (github:, shadcn:, internal:)",
          "Fetch and analyze source",
          "Transform imports to project paths",
          "Adapt: Auth.js, Prisma, OKLCH, RTL",
          "Create mirror-pattern structure",
          "Add i18n (Arabic + English)",
          "Register in block.json",
          "pnpm tsc --noEmit (validate)",
          "Quality audit (100-point score)",
        ],
        connects: ["template", "atom", "saas"],
        depends: ["atom", "prisma"],
      },
      {
        name: "migration",
        effect: "Create Prisma migration — reshape database safely",
        order: [
          f("prisma"),
          f("architecture"),
          p("Neon"),
          h("Auto-Format"),
          w("prisma"),
        ],
        steps: [
          "Modify prisma/models/*.prisma",
          "pnpm prisma migrate dev --name <desc>",
          "pnpm prisma generate",
          "Verify with Neon MCP if remote",
        ],
        connects: ["prisma", "feature", "saas"],
        depends: ["prisma"],
      },
    ],
  },
  {
    id: "ancient-runes",
    number: "III",
    name: "Ancient Runes",
    subtitle: "The foundational frameworks",
    description:
      "The ancient languages upon which everything else is built. Each carries the weight of an entire framework.",
    quote:
      "When you say prisma, you invoke not just a tool but a philosophy of data.",
    spells: [
      {
        name: "nextjs",
        effect: "Apply Next.js 16 patterns — App Router, Server Components",
        order: [f("nextjs"), f("react"), f("middleware"), f("nextjs")],
        steps: [
          "Async params/searchParams",
          "Server Components by default",
          "Server Actions with 'use server'",
          "Streaming with Suspense",
        ],
        connects: ["react", "typescript", "page"],
        depends: [],
      },
      {
        name: "react",
        effect: "Channel React 19 — hooks, concurrent features",
        order: [f("react"), f("nextjs"), f("typescript")],
        steps: [
          "useActionState",
          "useOptimistic",
          "use() hook",
          "React Hook Form + Zod",
        ],
        connects: ["nextjs", "component", "typescript"],
        depends: [],
      },
      {
        name: "typescript",
        effect: "Enforce strict mode — no any, Zod schemas, type guards",
        order: [f("typescript"), f("react"), f("nextjs")],
        steps: [
          "No any allowed",
          "Zod at boundaries",
          "Discriminated unions",
          "Prisma type integration",
        ],
        connects: ["react", "nextjs", "build"],
        depends: [],
      },
      {
        name: "prisma",
        effect: "Database oracle — queries, relations, Prisma 6",
        order: [f("prisma"), f("architecture"), p("Neon"), w("prisma")],
        steps: [
          "Multi-tenant schoolId",
          "Relations + indexes",
          "CRUD operations",
          "$extends patterns",
        ],
        connects: ["migration", "neon", "api"],
        depends: [],
      },
      {
        name: "tailwind",
        effect: "Tailwind CSS 4 — semantic tokens, responsive, RTL",
        order: [f("tailwind"), f("shadcn"), f("semantic"), w("tailwind")],
        steps: [
          "OKLCH colors",
          "CSS-first config (no JS)",
          "RTL logical properties (ms/me/ps/pe)",
          "Container queries",
        ],
        connects: ["shadcn", "component", "template"],
        depends: [],
      },
      {
        name: "shadcn",
        effect:
          "Load the shadcn/ui knowledge pack — registry, CLI, MCP, docs-block",
        order: [
          f("shadcn"),
          f("atom"),
          f("tailwind"),
          p("shadcn"),
          s("/shadcn"),
        ],
        steps: [
          "Say 'shadcn' → load CLI/MCP/registry/skills/directory + links",
          "Search registry via MCP",
          "Install to src/components/ui/",
          "Say 'shadcn docs' → the docs-block MDX pattern",
        ],
        connects: ["atom", "component", "tailwind"],
        depends: [],
      },
      {
        name: "rust",
        effect:
          "Rust 1.90 — thiserror, clippy pedantic, feature-colocated mod.rs",
        order: [f("rust"), f("typescript"), f("architecture"), w("rust")],
        steps: [
          "edition 2024, exact tauri pins",
          "unwrap denied outside tests",
          "mod.rs beside content.tsx",
          "clippy -D warnings",
        ],
        connects: ["tauri", "machine", "typescript"],
        depends: [],
      },
      {
        name: "tauri",
        effect:
          "Tauri 2 — inlined plugins, least-privilege capabilities, ts-rs types",
        order: [f("rust"), f("nextjs"), f("architecture"), w("rust")],
        steps: [
          "One plugin per feature via build.rs",
          "Capability scoped to /*/machine/*",
          "invoke(plugin:<feature>|<cmd>)",
          "Types flow Rust to TS",
        ],
        connects: ["rust", "machine", "nextjs"],
        depends: [],
      },
      {
        name: "machine",
        effect:
          "The machine desktop app — a thin Rust shell over native claude/codex/opencode CLIs",
        order: [f("rust"), f("nextjs"), f("architecture")],
        steps: [
          "Spawn unmodified CLIs on the owner's login",
          "No model proxy, no agent runtime",
          "Feature folder = UI + Rust",
          "MACHINE_ONLY=<feature> cargo test",
        ],
        connects: ["rust", "tauri", "catalog"],
        depends: [],
      },
      {
        name: "catalog",
        effect:
          "The machine catalog — per-item skills and agents surfaced in the desktop app",
        order: [f("rust"), f("nextjs"), f("product")],
        steps: [
          "Each item a feature folder",
          "Dispatch across claude/codex/opencode",
          "Arabic-first copy",
          "Rust re-validates inputs",
        ],
        connects: ["machine", "rust"],
        depends: [],
      },
    ],
  },
  {
    id: "conjuration",
    number: "IV",
    name: "Conjuration",
    subtitle: "Summoning UI elements",
    description:
      "Each incantation calls forth a specific UI pattern — complete, styled, ready. Combine with a noun and the spell adapts.",
    quote:
      "table users, form settings, modal confirm — the spell adapts to your intent.",
    spells: [
      {
        name: "table",
        effect: "DataTable with sorting, filtering, pagination",
        order: [f("block"), f("prisma"), p("shadcn")],
        steps: [
          "@tanstack/react-table",
          "Column definitions",
          "Server-side filtering",
          "Row actions",
        ],
        connects: ["block", "prisma"],
        depends: ["shadcn"],
      },
      {
        name: "header",
        effect: "Page header with navigation",
        order: [f("template"), p("shadcn")],
        steps: ["Sticky top", "Responsive", "Mobile hamburger"],
        connects: ["navbar", "template"],
        depends: ["shadcn"],
      },
      {
        name: "menu",
        effect: "Navigation menu or sidebar",
        order: [f("template"), p("shadcn")],
        steps: ["Collapsible", "Icon + label", "Active state"],
        connects: ["sidebar", "navbar"],
        depends: ["shadcn"],
      },
      {
        name: "form",
        effect: "Form with validation",
        order: [f("react"), f("block"), p("shadcn")],
        steps: [
          "React Hook Form + Zod",
          "shadcn Form component",
          "Server Action on submit",
        ],
        connects: ["api", "block"],
        depends: ["shadcn", "react"],
      },
      {
        name: "modal",
        effect: "Dialog — appears exactly when needed",
        order: [f("shadcn"), f("atom"), p("shadcn")],
        steps: ["Radix Dialog", "ConfirmDialog pattern", "Keyboard dismiss"],
        connects: ["form", "atom"],
        depends: ["shadcn"],
      },
      {
        name: "card",
        effect: "Card variations with flexible content",
        order: [f("atom"), p("shadcn")],
        steps: ["Card + Badge + Avatar", "Semantic tokens", "Responsive grid"],
        connects: ["atom", "template"],
        depends: ["shadcn"],
      },
      {
        name: "sidebar",
        effect: "Sidebar navigation — collapsible",
        order: [f("template"), p("shadcn")],
        steps: ["SidebarProvider", "Collapsible groups", "Keyboard toggle"],
        connects: ["menu", "dashboard"],
        depends: ["shadcn"],
      },
      {
        name: "footer",
        effect: "Footer component — multi-column layout",
        order: [f("template"), p("shadcn")],
        steps: ["Multi-column responsive", "Social links", "Copyright"],
        connects: ["template", "landing"],
        depends: ["shadcn"],
      },
      {
        name: "hero",
        effect: "Hero section — the grand entrance",
        order: [f("template"), p("shadcn")],
        steps: [
          "Centered/split/gradient",
          "CTA buttons",
          "Responsive typography",
        ],
        connects: ["landing", "template"],
        depends: ["shadcn"],
      },
      {
        name: "navbar",
        effect: "Top navigation bar",
        order: [f("template"), p("shadcn")],
        steps: [
          "NavigationMenu from Radix",
          "Dropdown menus",
          "Mobile sheet",
          "Auth state",
        ],
        connects: ["header", "auth"],
        depends: ["shadcn"],
      },
    ],
  },
  {
    id: "dark-arts",
    number: "V",
    name: "The Dark Arts of Features",
    subtitle: "N.E.W.T.-level system enchantments",
    description:
      "Not dark in nature, but dark in complexity. Each creates an entire system — multiple agents, MCP servers, and spell chains working in concert.",
    quote:
      "saas billing orchestrates 6 familiars, opens 3 portals, and generates an entire billing system. From two words.",
    spells: [
      {
        name: "auth",
        effect: "Complete authentication — NextAuth v5, JWT, OAuth, middleware",
        order: [
          f("authjs"),
          f("middleware"),
          f("prisma"),
          f("nextjs"),
          w("auth"),
        ],
        steps: [
          "Configure auth.ts with PrismaAdapter",
          "Set up OAuth + Credentials providers",
          "JWT/session callbacks (id, role, schoolId)",
          "Route handler at api/auth/[...nextauth]",
          "Middleware for route protection",
          "SessionProvider in layout",
          "Type extensions in next-auth.d.ts",
        ],
        connects: ["middleware", "prisma", "admin"],
        depends: ["prisma"],
      },
      {
        name: "saas",
        effect: "Database schema + server actions + UI + billing integration",
        order: [
          f("orchestration"),
          f("architecture"),
          f("prisma"),
          f("nextjs"),
          f("shadcn"),
          f("react"),
          p("Stripe"),
          p("Neon"),
          p("shadcn"),
          s("/saas"),
          w("prisma"),
          w("auth"),
        ],
        steps: [
          "Database schema (Prisma model)",
          "Relations + migration",
          "Server actions with CRUD + Zod",
          "UI: DataTable, Forms, Detail views",
          "Pages: App Router routes",
          "Integrations: Stripe, auth, analytics",
        ],
        connects: ["block", "migration", "deploy"],
        depends: ["prisma", "auth"],
      },
      {
        name: "dashboard",
        effect: "Dashboard layout with charts, metrics, data viz",
        order: [
          f("template"),
          f("block"),
          f("react"),
          f("prisma"),
          p("shadcn"),
        ],
        steps: [
          "Sidebar layout",
          "Stat cards (atom)",
          "Charts (lazy loaded)",
          "Data tables (block)",
          "Promise.all for parallel fetch",
        ],
        connects: ["sidebar", "table", "card"],
        depends: ["auth", "prisma"],
      },
      {
        name: "landing",
        effect: "Landing page — hero, features, pricing, testimonials, footer",
        order: [f("template"), f("atom"), f("tailwind"), p("shadcn")],
        steps: [
          "Compose multiple template sections",
          "Each section is a Server Component",
          "Responsive design",
        ],
        connects: ["hero", "footer", "template"],
        depends: [],
      },
      {
        name: "checkout",
        effect: "Payment checkout flow — cart, Stripe, confirmation",
        order: [
          f("block"),
          f("architecture"),
          f("prisma"),
          p("Stripe"),
          w("auth"),
          w("prisma"),
        ],
        steps: [
          "Stripe integration",
          "Order model",
          "Checkout form",
          "Payment processing",
          "Webhook handler",
        ],
        connects: ["stripe", "auth", "saas"],
        depends: ["auth", "prisma", "stripe"],
      },
      {
        name: "settings",
        effect: "Settings page — forms, tabs, preferences",
        order: [f("nextjs"), f("template"), f("react"), w("auth")],
        steps: [
          "Mirror-pattern page",
          "Tab sections",
          "Server actions",
          "Auth checks",
        ],
        connects: ["profile", "auth"],
        depends: ["auth"],
      },
      {
        name: "profile",
        effect: "User profile — avatar, details, activity",
        order: [f("nextjs"), f("template"), f("react"), w("auth")],
        steps: [
          "Mirror-pattern page",
          "Avatar upload",
          "Form editing",
          "Activity history",
        ],
        connects: ["settings", "auth"],
        depends: ["auth"],
      },
      {
        name: "admin",
        effect: "Admin panel — user management, analytics",
        order: [f("nextjs"), f("template"), f("react"), w("auth")],
        steps: [
          "Role guard (ADMIN)",
          "User management",
          "Analytics dashboard",
          "Configuration",
        ],
        connects: ["dashboard", "auth"],
        depends: ["auth"],
      },
      {
        name: "onboarding",
        effect: "User onboarding — steps, progress, completion",
        order: [f("nextjs"), f("template"), f("react")],
        steps: [
          "Multi-step wizard",
          "Progress indicator",
          "Completion callback",
          "First-use detection",
        ],
        connects: ["auth", "dashboard"],
        depends: ["auth"],
      },
      {
        name: "pwa",
        effect:
          "Installable, offline-capable, push-enabled — per-tenant manifest, a service worker that respects auth, the outbox, and Web Push on Next 16",
        order: [
          f("pwa"),
          s("/pwa"),
          p("chrome-devtools"),
          p("context7"),
          w("next-16"),
        ],
        steps: [
          "audit <url> — pwa-audit.mjs checks install criteria, every icon, the precache list for redirects",
          "Icons 72/96/192/512 + apple-touch-icon from the 512 master; viewport.themeColor",
          "app/manifest.ts resolves host → tenant → name, lang, dir, theme_color (start_url stays relative)",
          "Service worker: locale-explicit precache, static cache-first, HTML + API network-only, offline fallback",
          "Outbox kind for any write that must survive offline — idempotent on a natural key",
          "push — PushSubscription model, VAPID keys, web-push processor on the push cron, preferences toggle",
          "Verify: audit 0 FAIL, offline page renders, outbox replays as duplicate, push round-trip",
        ],
        connects: [
          "performance",
          "notifications",
          "cloudflare",
          "deploy",
          "handover",
        ],
        depends: [
          "app/manifest.ts",
          "public/service-worker.js",
          "src/lib/offline/",
        ],
      },
    ],
  },
  {
    id: "animation",
    number: "VI",
    name: "Animation Charms",
    subtitle: "Giving life to stillness",
    description:
      "The ancient art of making the inanimate move with purpose. Framer Motion is the wand, intent is the magic.",
    quote:
      "Like the Weasley twins' fireworks — magnificent in moderation, catastrophic in excess.",
    spells: [
      {
        name: "motion",
        effect: "Breathe Framer Motion into components",
        order: [f("react"), f("tailwind"), s("/motion"), h("Auto-Format")],
        steps: [
          "motion.div with initial/animate/exit",
          "Variants for orchestrated sequences",
          "Layout animations",
        ],
        connects: ["animation", "transition"],
        depends: [],
      },
      {
        name: "animation",
        effect: "CSS or Framer animations",
        order: [f("react"), f("tailwind"), s("/motion")],
        steps: [
          "@keyframes for simple effects",
          "Framer Motion for complex choreography",
        ],
        connects: ["motion", "scroll"],
        depends: [],
      },
      {
        name: "transition",
        effect: "Page transitions — smooth apparition between views",
        order: [f("react"), f("nextjs"), s("/motion")],
        steps: [
          "AnimatePresence wrapping routes",
          "Exit animations before new page mounts",
        ],
        connects: ["motion", "page"],
        depends: [],
      },
      {
        name: "gesture",
        effect: "Touch and drag interactions",
        order: [f("react"), s("/motion")],
        steps: [
          "whileHover, whileTap",
          "drag with dragConstraints",
          "Spring physics",
        ],
        connects: ["motion", "animation"],
        depends: [],
      },
      {
        name: "scroll",
        effect: "Scroll-triggered animations",
        order: [f("react"), s("/motion")],
        steps: [
          "whileInView with viewport({ once: true })",
          "Intersection Observer",
        ],
        connects: ["motion", "hero"],
        depends: [],
      },
      {
        name: "skeleton",
        effect:
          "Layout-matching shimmer shapes while data loads — no spinners, no jumps",
        order: [
          f("react"),
          f("nextjs"),
          f("tailwind"),
          s("/skeleton"),
          w("loading"),
        ],
        steps: [
          "Audit routes without loading.tsx, spinners and null fallbacks",
          "Kit atoms (SkeletonDataTable, SkeletonStats, SkeletonForm …) + animate-shimmer",
          "loading.tsx per route mirroring the page's real layout classes",
          "role=status + sr-only label; RTL sweep; never above notFound()",
        ],
        connects: ["suspense", "streaming", "blur"],
        depends: [],
      },
      {
        name: "blur",
        effect: "Images arrive blurred and sharpen into focus as they load",
        order: [
          f("react"),
          f("nextjs"),
          f("tailwind"),
          s("/blur"),
          w("loading"),
        ],
        steps: [
          "BlurImage atom — next/image + blur-xl scale-105 → blur-none on load",
          "LQIP: static import → stored at upload → stock map → neutral",
          "Convert <img> and bare next/image surfaces, hero first",
          "Verify mid-load under throttled network",
        ],
        connects: ["skeleton", "motion", "performance"],
        depends: [],
      },
    ],
  },
  {
    id: "defense",
    number: "VII",
    name: "Defense Against the Dark Arts",
    subtitle: "Protection from bugs and entropy",
    description:
      "The spells that protect your code from dark forces: bugs, vulnerabilities, regressions, and the slow entropy of neglect.",
    quote:
      "Constant vigilance! A codebase without tests is a castle without wards.",
    spells: [
      {
        name: "test",
        effect: "Generate tests — Vitest for units, Playwright for journeys",
        order: [
          f("test"),
          f("react"),
          f("nextjs"),
          p("Browser"),
          s("/test"),
          w("testing"),
        ],
        steps: [
          "Vitest unit/component tests",
          "Playwright E2E (chromium/firefox/webkit/mobile)",
          "95%+ coverage target",
          "Test accounts with configured credentials",
        ],
        connects: ["e2e", "coverage", "build"],
        depends: [],
      },
      {
        name: "e2e",
        effect: "End-to-end tests across all browsers",
        order: [f("test"), p("Browser"), w("testing")],
        steps: [
          "Playwright all browsers",
          "browser-headed MCP for auth flows",
          "Visual regression",
        ],
        connects: ["test", "handover"],
        depends: [],
      },
      {
        name: "handover",
        effect:
          "UI verification — runs the niche keywords on a URL or every route in a block",
        order: [f("quality"), p("Browser"), s("/handover")],
        steps: [
          "Detect mode: argument starts with / → URL mode (12 niche keywords)",
          "Bare word → block mode (debug, flow, responsive, lang per route)",
          "Delegate each pass to the niche keyword definition",
          "Collect verdicts, write sentinel on PASS",
          "Report: BLOCKED or READY FOR DEMO",
        ],
        connects: ["e2e", "check", "test", "release"],
        depends: [],
      },
      {
        name: "qa",
        effect:
          "Autonomous block QA — detect, adversarially verify, fix safe tiers, one signoff issue",
        order: [f("quality"), p("Browser"), s("/qa")],
        steps: [
          "Detect across every route + the block source",
          "Adversarially verify every FAIL — refute or confirm",
          "Auto-fix tier A (mechanical) and tier B (build-gated)",
          "Persist the verdict to blocks.json",
          "Open ONE human-signoff issue carrying only the residual",
        ],
        connects: ["handover", "check", "release"],
        depends: [],
      },
      {
        name: "coverage",
        effect: "Reveal test coverage — the Marauder's Map",
        order: [f("test"), w("testing")],
        steps: [
          "pnpm test --coverage",
          "V8 provider",
          "Lines, branches, functions, statements",
        ],
        connects: ["test"],
        depends: ["test"],
      },
      {
        name: "review",
        effect: "Code review — examining decisions",
        order: [f("pattern"), f("architecture"), f("typescript"), f("react")],
        steps: [
          "Server/client boundaries",
          "Sequential data fetching",
          "Form validation",
          "Multi-tenant schoolId",
          "Semantic tokens",
        ],
        connects: ["audit", "security"],
        depends: [],
      },
      {
        name: "security",
        effect: "OWASP Top 10 security audit",
        order: [
          f("guardian"),
          f("authjs"),
          f("pattern"),
          p("Sentry"),
          s("/security"),
          w("auth"),
        ],
        steps: [
          "OWASP Top 10 scan",
          "Input validation + output encoding",
          "Auth flow analysis",
          "pnpm audit (dependencies)",
          "Environment check",
        ],
        connects: ["audit", "auth", "review"],
        depends: [],
      },
      {
        name: "audit",
        effect: "Full quality audit — security + performance + quality",
        order: [f("guardian"), f("pattern"), f("performance"), f("test")],
        steps: [
          "Security sweep",
          "Performance check",
          "Code quality",
          "Accessibility",
          "Testing coverage",
        ],
        connects: ["security", "performance", "test"],
        depends: [],
      },
      {
        name: "bench",
        effect:
          "Measure the engine on its own labeled cases — dispatch accuracy, then propose holdout-gated fixes",
        order: [
          f("quality"),
          s("/bench"),
          m(".claude/memory/skill-scores.json"),
        ],
        steps: [
          "Extract labeled cases from the fleet's own trigger phrases + vocabulary (deterministic, never an LLM)",
          "Dispatch batched cases against the verbatim frontmatter listing, on the session model",
          "Adversarially adjudicate every miss before it may count against the engine",
          "Score in pure JS — top1_hard, fp_rate, destructive_fp, holdout gap, confusion",
          "Persist the longitudinal series; propose tuning only on holdout gain, human commits",
        ],
        connects: ["health", "qa", "economy"],
        depends: [],
      },
      {
        name: "analyze",
        effect: "Cross-artifact consistency — spec vs schema vs code vs tests",
        order: [f("product"), f("architecture"), f("typescript"), f("prisma")],
        steps: [
          "Read spec acceptance criteria",
          "Compare schema to spec data model",
          "Verify code implements all spec actions",
          "Check tests cover acceptance criteria",
          "Report: consistent / drift / missing",
        ],
        connects: ["review", "ready", "audit"],
        depends: [],
      },
      {
        name: "constitution",
        effect:
          "Read or update project constitution — immutable governance principles",
        order: [f("architecture"), f("pattern"), m("preferences")],
        steps: [
          "Read current CLAUDE.md governance sections",
          "Compare against constitution principles",
          "Flag violations or drift",
          "Propose updates if principles evolved",
          "Write updated constitution to CLAUDE.md",
        ],
        connects: ["review", "analyze"],
        depends: [],
      },
      {
        name: "accessibility",
        effect: "WCAG 2.1 AA compliance check",
        order: [f("semantic"), f("tailwind"), f("shadcn")],
        steps: [
          "Semantic HTML",
          "ARIA labels",
          "Keyboard navigation",
          "Color contrast",
          "Focus management",
        ],
        connects: ["audit", "review"],
        depends: [],
      },
      {
        name: "optimize",
        effect: "Performance optimization",
        order: [f("performance"), f("nextjs"), f("react"), p("Vercel")],
        steps: [
          "Identify bottlenecks",
          "Apply optimizations",
          "Verify improvement",
        ],
        connects: ["performance", "build"],
        depends: [],
      },
      {
        name: "performance",
        effect: "Core Web Vitals diagnostic",
        order: [
          f("performance"),
          f("nextjs"),
          f("react"),
          f("prisma"),
          p("Vercel"),
          p("Neon"),
          s("/performance"),
        ],
        steps: [
          "Core Web Vitals (LCP <2.5s, INP <200ms, CLS <0.1)",
          "Bundle analysis (ANALYZE=true)",
          "DB query optimization (N+1, indexes)",
          "React rendering profiling",
          "Memory leak detection",
          "7 quality gates report",
        ],
        connects: ["optimize", "build", "deploy"],
        depends: [],
      },
    ],
  },
  {
    id: "reparo",
    number: "VIII",
    name: "Reparo",
    subtitle: "The mending spells",
    description:
      "When things break — and they will — these incantations diagnose and repair with surgical precision.",
    quote: "A true master does not fear errors. They cast fix and move on.",
    spells: [
      {
        name: "fix",
        effect: "Auto-repair all lint, type, and build errors",
        order: [f("build"), f("typescript"), s("/fix"), h("Auto-Format")],
        steps: [
          "TypeScript check",
          "Auto-fix type errors",
          "Lint fix",
          "Build verify",
        ],
        connects: ["build", "error"],
        depends: [],
      },
      {
        name: "error",
        effect: "Scan for errors and fix them",
        order: [f("build"), f("sse"), f("typescript"), p("Sentry")],
        steps: [
          "204+ error patterns",
          "Dictionary access, Prisma types",
          "Missing schoolId, hooks in server components",
          "95% auto-fix rate",
        ],
        connects: ["fix", "scan"],
        depends: [],
      },
      {
        name: "scan",
        effect: "Sweep entire codebase for issues",
        order: [f("build"), f("sse"), f("typescript")],
        steps: ["Anti-patterns", "Type errors", "Unused imports", "Dead code"],
        connects: ["fix", "error", "lint"],
        depends: [],
      },
      {
        name: "lint",
        effect: "Run ESLint",
        order: [f("build")],
        steps: ["pnpm lint", "Report issues with file paths and lines"],
        connects: ["fix", "format"],
        depends: [],
      },
      {
        name: "format",
        effect: "Run Prettier",
        order: [h("Auto-Format")],
        steps: [
          "npx prettier --write",
          "Auto-Format hook already runs on every edit",
        ],
        connects: ["lint", "fix"],
        depends: [],
      },
      {
        name: "type-check",
        effect: "TypeScript strict checking — Veritaserum for types",
        order: [f("typescript")],
        steps: [
          "pnpm tsc --noEmit",
          "Report errors with locations",
          "No JS emitted, pure validation",
        ],
        connects: ["build", "fix"],
        depends: [],
      },
      {
        name: "report",
        effect:
          "List the open user reports, let a human take or reject each, fix the accepted ones",
        order: [
          f("report"),
          f("quality"),
          f("sse"),
          f("build"),
          p("GitHub"),
          p("Browser"),
        ],
        steps: [
          "Session start: the hook lists the open report queue across all repos (one search call) — it never fixes",
          "LIST: gh search issues --owner databayt --label report --state open → numbered table (accepted → verified → team → needs-human → low-confidence → legacy)",
          "CHOOSE: Abdout takes / rejects in prose (AskUserQuestion only for ≤4 rows, never in an autonomous session)",
          "APPLY: taken → `accepted` label + comment; rejected → closed as not planned with the reason",
          "READ: gh issue view → page URL + description + score-block (team, bucket, scores)",
          "LOCATE: URL → route directory (src/app/) + component directory (src/components/)",
          "CONTEXT: read CLAUDE.md, README.md, ISSUE.md for the feature",
          "VALIDATE: accepted still has to be a bug the QA scope allows — data gaps and feature requests go back with a comment",
          "SEE + DEBUG: screenshot page, check console errors, network failures",
          "FIX: edit minimum code in component directory",
          "BUILD: pnpm tsc --noEmit + pnpm build — verify no regressions",
          "PUSH: conventional commit (fix: … Closes #N) straight to main",
          "VERIFY: kun redeploys on push; hogwarts/mkan need /deploy (Cloudflare)",
          "CLOSE: close issue with fix summary and which platform has it",
        ],
        connects: ["fix", "error", "build", "deploy"],
        depends: [],
      },
    ],
  },
  {
    id: "quill",
    number: "IX",
    name: "Quill Charms",
    subtitle: "The spells of documentation",
    description:
      "Often neglected, always essential. Like Madam Pince guarding the library, these preserve knowledge.",
    quote:
      "The Memory Charms done right — instead of erasing knowledge, they preserve it.",
    spells: [
      {
        name: "docs",
        effect: "Generate MDX documentation",
        order: [f("comment"), f("pattern"), s("/docs"), h("Auto-Format")],
        steps: [
          "Installation",
          "Usage",
          "Props table",
          "Examples",
          "API reference",
        ],
        connects: ["readme", "storybook"],
        depends: [],
      },
      {
        name: "readme",
        effect: "Create or update the README",
        order: [f("comment"), s("/docs")],
        steps: [
          "Project description",
          "Installation",
          "Quick start",
          "Contributing",
        ],
        connects: ["docs", "changelog"],
        depends: [],
      },
      {
        name: "api-docs",
        effect: "API documentation — every endpoint",
        order: [f("comment"), f("typescript"), s("/docs")],
        steps: [
          "Endpoint descriptions",
          "Request/response schemas",
          "Auth requirements",
          "Error codes",
        ],
        connects: ["docs", "api"],
        depends: [],
      },
      {
        name: "storybook",
        effect: "Component stories",
        order: [f("comment"), s("/docs")],
        steps: [
          "*.stories.tsx files",
          "Default + variant stories",
          "Interactive args table",
        ],
        connects: ["docs", "component"],
        depends: [],
      },
      {
        name: "changelog",
        effect: "Update changelog from commit history",
        order: [f("comment"), s("/docs")],
        steps: [
          "Parse conventional commits",
          "Group by type (feat, fix, refactor)",
        ],
        connects: ["docs", "push"],
        depends: [],
      },
    ],
  },
  {
    id: "geminio",
    number: "X",
    name: "Geminio",
    subtitle: "Duplication and summoning",
    description:
      "Why build from scratch? These clone, copy, and adapt existing work — the Geminio charm applied to code.",
    quote:
      "clone table from codebase summons the DataTable. clone vercel/ai reaches across GitHub.",
    spells: [
      {
        name: "clone",
        effect: "Clone from codebase or any GitHub repo",
        order: [
          f("github"),
          f("shadcn"),
          p("GitHub"),
          p("shadcn"),
          s("/clone"),
          h("Auto-Format"),
          w("org-refs"),
        ],
        steps: [
          "Fetch source (GitHub, shadcn, or local)",
          "Analyze dependencies",
          "Adapt imports to local structure",
          "Apply conventions (OKLCH, RTL, Auth.js, Prisma)",
          "Update registry",
        ],
        connects: ["copy", "fork", "extend"],
        depends: [],
      },
      {
        name: "copy",
        effect: "Copy a component — identical but independent",
        order: [f("github"), h("Auto-Format"), w("org-refs")],
        steps: ["Same as clone, source always local"],
        connects: ["clone"],
        depends: [],
      },
      {
        name: "fork",
        effect: "Create a variant — free to diverge",
        order: [f("github"), h("Auto-Format"), w("org-refs")],
        steps: ["Same as clone + rename", "Original untouched"],
        connects: ["clone", "extend"],
        depends: [],
      },
      {
        name: "extend",
        effect: "Inherit and modify — building on giants",
        order: [f("github"), h("Auto-Format"), w("org-refs")],
        steps: ["Wrap/extend rather than duplicate", "Preserve base interface"],
        connects: ["clone", "fork"],
        depends: [],
      },
      {
        name: "upstream",
        effect: "Pull changes from upstream",
        order: [f("git"), f("github"), p("GitHub"), w("multi-repo")],
        steps: [
          "Fetch upstream changes",
          "Merge or rebase",
          "Resolve conflicts",
        ],
        connects: ["sync", "clone"],
        depends: [],
      },
      {
        name: "reverse",
        effect:
          "Tear down how a competitor's feature works — requests, routes, API shape — with evidence",
        order: [s("/reverse"), f("rnd"), w("cowork-bridge")],
        steps: [
          "Script the feature as a browser scenario (or read the HAR / app)",
          "Capture evidence with REA",
          "Write TEARDOWN.md with cited claims + unknowns",
          "Propose our build → /idea",
        ],
        connects: ["clone", "idea"],
        depends: [],
      },
    ],
  },
  {
    id: "summoning",
    number: "XI",
    name: "Summoning Charms",
    subtitle: "Portals to external realms",
    description:
      "Each word opens a portal to a powerful service beyond your machine. The Floo Network, but for code.",
    quote:
      "Each portal stays open for the duration of your session. Use them freely.",
    spells: [
      {
        name: "github",
        effect: "Repos, PRs, issues, Actions, code search",
        order: [f("github"), p("GitHub")],
        steps: [
          "Repository management",
          "Pull request workflows",
          "Issue tracking",
          "Code search across repos",
        ],
        connects: ["push", "clone", "deploy"],
        depends: [],
      },
      {
        name: "figma",
        effect: "Design files, components, visual truth",
        order: [p("Figma")],
        steps: [
          "get_design_context",
          "get_screenshot",
          "get_metadata",
          "create_design_system_rules",
        ],
        connects: ["component", "template"],
        depends: [],
      },
      {
        name: "linear",
        effect: "Issues, projects, sprint tracking",
        order: [p("Linear")],
        steps: ["Issue management", "Project tracking", "Sprint planning"],
        connects: ["plan", "story"],
        depends: [],
      },
      {
        name: "slack",
        effect: "Messages, channels, team communication",
        order: [p("Slack")],
        steps: ["Send messages", "Read channels", "Team notifications"],
        connects: [],
        depends: [],
      },
      {
        name: "notion",
        effect: "Documents, databases, wikis",
        order: [p("Notion")],
        steps: ["Page creation", "Database queries", "Wiki management"],
        connects: ["docs"],
        depends: [],
      },
      {
        name: "sentry",
        effect: "Error monitoring, exception traces",
        order: [p("Sentry"), f("sse")],
        steps: ["Error monitoring", "Exception traces", "Release tracking"],
        connects: ["error", "debug"],
        depends: [],
      },
      {
        name: "stripe",
        effect: "Payments, subscriptions, invoices",
        order: [p("Stripe")],
        steps: [
          "Payment processing",
          "Subscription management",
          "Webhook events",
          "Customer management",
        ],
        connects: ["checkout", "saas"],
        depends: [],
      },
      {
        name: "vercel",
        effect: "Deployments, domains, the edge",
        order: [f("deploy"), p("Vercel")],
        steps: [
          "Deploy management",
          "Build logs",
          "Runtime logs",
          "Domain configuration",
        ],
        connects: ["deploy", "ship"],
        depends: [],
      },
      {
        name: "analytics",
        effect: "User behavior, funnels, feature flags",
        order: [p("PostHog")],
        steps: [
          "User behavior tracking",
          "Funnel analysis",
          "Session recordings",
          "Feature flags",
        ],
        connects: ["performance"],
        depends: [],
      },
      {
        name: "neon",
        effect: "PostgreSQL branches, database management",
        order: [f("prisma"), p("Neon")],
        steps: [
          "run_sql",
          "create_branch",
          "prepare_database_migration",
          "explain_sql_statement",
          "list_slow_queries",
        ],
        connects: ["prisma", "migration"],
        depends: [],
      },
      {
        name: "facebook",
        effect:
          "Connect a brand's Facebook Page to the pipeline — grant, permanent token, registration, a verified-then-retracted first post",
        order: [f("marketing"), s("/facebook")],
        steps: [
          "The Page id is NOT the number in profile.php?id= — that is the profile number and Graph rejects it (error_subcode 33); take the real id from the Page picker or /me/accounts",
          "App must be Business type — a Consumer app can never request Pages scopes ('Invalid Scopes') and the type cannot be changed after creation",
          "If the app already holds other Pages, Generate Access Token SILENTLY re-issues the old grant — click Edit settings → Select all → Continue → Save, then Generate",
          "Never revoke the app to force a fresh dialog: it invalidates every other brand's permanent Page token",
          "Long-lived exchange needs no app secret — the Access Token Debugger's 'Extend Access Token' does it, then /me/accounts derives the Page token",
          "Require type: PAGE and expires_at: 0 before storing anything; a token that expires is a scheduled outage",
          "/me/accounts returns only personally-owned Pages — a Business-Portfolio Page is granted and postable but absent there",
          "Register in four files (products.ts, carousel schema.ts, brands.ts, docs meta.json + <brand>.mdx); transport code never changes, env resolves by suffix",
          "Env FACEBOOK_PAGE_ID_<BRAND> / FACEBOOK_PAGE_ACCESS_TOKEN_<BRAND> in .env, .env.example, and Vercel production+preview+development",
          "Prove with a real post (health check alone is insufficient), read it back for a live permalink, then retract it — and re-check every sibling brand, since a grant change is when their tokens break",
        ],
        connects: ["social", "publish", "draft", "approve", "measure"],
        depends: [],
      },
    ],
  },
  {
    id: "divination",
    number: "XII",
    name: "Divination",
    subtitle: "Seeing ahead",
    description:
      "Planning and time itself — user stories, recurring loops, goals that outlive a turn, cloud routines that run while you sleep, and deterministic multi-agent workflows.",
    quote:
      "schedule a routine before bed; wake to a finished sweep. The best divination is automation.",
    spells: [
      {
        name: "story",
        effect: "Capture a user story — persona, acceptance criteria, scope",
        order: [f("orchestration"), p("GitHub"), s("/idea")],
        steps: [
          "Frame as a user story — as a <persona>, I can <action>",
          "Write acceptance criteria",
          "Land it as a structured issue via the idea stage",
        ],
        connects: ["idea", "plan"],
        depends: [],
      },
      {
        name: "loop",
        effect:
          "Recurring execution — fixed interval or self-paced (built-in /loop)",
        order: [s("/loop")],
        steps: [
          "/loop 5m <prompt> — fixed interval (cron-style)",
          "/loop <prompt> — self-paced; Claude picks each delay",
          "Bare /loop — built-in maintenance list (customize via .claude/loop.md)",
          "Session-scoped: Esc stops it; recurring tasks expire in 7 days",
        ],
        connects: ["goal", "schedule"],
        depends: [],
      },
      {
        name: "goal",
        effect:
          "Work across turns until a completion condition is met (built-in /goal)",
        order: [s("/goal")],
        steps: [
          "State the completion condition up front",
          "Claude iterates — fix, verify, repeat — until it holds",
          "Report the evidence that the goal is met",
        ],
        connects: ["loop"],
        depends: [],
      },
      {
        name: "schedule",
        effect:
          "Cloud routines — scheduled, API, or GitHub-triggered agent runs (built-in /schedule)",
        order: [s("/schedule")],
        steps: [
          "Recurring cron or one-off timestamp — runs on Anthropic infra",
          "API trigger: POST /routines/{id}/fire with a bearer token",
          "GitHub triggers: PR opened/merged, issue labeled — with filters",
          "Usage draws from the subscription; daily per-account cap",
        ],
        connects: ["loop", "monitor"],
        depends: [],
      },
      {
        name: "workflow",
        effect:
          "Deterministic multi-agent orchestration — saved scripts fan out subagents",
        order: [f("orchestration"), m(".claude/workflows/")],
        steps: [
          "Explicit opt-in only — workflows can spawn dozens of agents",
          "Saved: handover.js (12 keywords via 7 tiered agents), qa.js (block QA)",
          "pipeline() by default; parallel() only for true barriers",
          "Resume a paused run via its runId — cached stages replay free",
        ],
        connects: ["handover", "qa"],
        depends: [],
      },
    ],
  },
  {
    id: "performance-magic",
    number: "XIII",
    name: "Advanced Spellwork",
    subtitle: "Performance magic",
    description:
      "N.E.W.T.-level incantations. They don't create — they refine. Faster, smaller, sharper.",
    quote:
      "parallelize alone can improve performance 2-10x. This is not theory — it is power.",
    spells: [
      {
        name: "parallelize",
        effect: "Sequential to Promise.all() — the Time-Turner",
        order: [f("react"), f("performance")],
        steps: [
          "Find sequential await chains",
          "Convert to Promise.all()",
          "Verify no dependencies between calls",
        ],
        connects: ["waterfall", "performance"],
        depends: [],
      },
      {
        name: "waterfall",
        effect: "Detect and eliminate request waterfalls",
        order: [f("performance"), f("react")],
        steps: [
          "Profile with React DevTools",
          "Identify sequential fetches",
          "Restructure to parallel",
        ],
        connects: ["parallelize", "performance"],
        depends: [],
      },
      {
        name: "bundle",
        effect: "Analyze bundle, recommend splits — Reducio",
        order: [f("build"), f("performance")],
        steps: [
          "ANALYZE=true pnpm build",
          "Identify large dependencies",
          "Suggest code splits",
          "Tree-shaking opportunities",
        ],
        connects: ["lazy", "barrel"],
        depends: [],
      },
      {
        name: "lazy",
        effect: "Dynamic imports — appear only when summoned",
        order: [f("react"), f("nextjs")],
        steps: [
          "next/dynamic with { ssr: false }",
          "For heavy components (Monaco, charts, maps)",
        ],
        connects: ["bundle", "suspense"],
        depends: [],
      },
      {
        name: "suspense",
        effect: "Suspense boundaries — progressive loading",
        order: [f("react"), f("nextjs")],
        steps: [
          "<Suspense fallback={...}>",
          "Wrap async Server Components",
          "Show skeleton while loading",
        ],
        connects: ["streaming", "lazy", "skeleton"],
        depends: [],
      },
      {
        name: "memo",
        effect: "useMemo/useCallback — preserve computations",
        order: [f("react")],
        steps: [
          "Profile first to prove need",
          "React Compiler handles most cases",
          "Manual memo for remaining hotspots",
        ],
        connects: ["react", "optimize"],
        depends: [],
      },
      {
        name: "server-component",
        effect: "Convert to Server Component",
        order: [f("nextjs"), f("react")],
        steps: [
          'Remove "use client"',
          "Extract hooks into child Client Components",
          "Reduce client bundle",
        ],
        connects: ["nextjs", "bundle"],
        depends: [],
      },
      {
        name: "streaming",
        effect: "Streaming with Suspense — progressive results",
        order: [f("nextjs"), f("react")],
        steps: [
          "Parallel async Server Components",
          "Each wrapped in Suspense",
          "Results arrive as ready",
        ],
        connects: ["suspense", "parallelize"],
        depends: [],
      },
      {
        name: "barrel",
        effect: "Fix barrel imports — eliminate 200-800ms curse",
        order: [f("build"), f("structure")],
        steps: [
          "Replace import { X } from '@/components'",
          "Use import { X } from '@/components/ui/x'",
          "Direct imports only",
        ],
        connects: ["bundle", "build"],
        depends: [],
      },
      {
        name: "dedup",
        effect: "React.cache() — the spell that remembers",
        order: [f("react")],
        steps: [
          "Wrap shared fetching in React.cache()",
          "Request-level memoization",
          "No duplicate server calls",
        ],
        connects: ["server-component", "performance"],
        depends: [],
      },
    ],
  },
  {
    id: "portkeys",
    number: "XIV",
    name: "Portkeys",
    subtitle: "Teleportation to other repos",
    description:
      "Speak a reference incantation and your context shifts to another repository — its patterns, its hard-won wisdom.",
    quote:
      "auth like hogwarts transports the auth pattern. table from codebase summons the DataTable.",
    spells: [
      {
        name: "from codebase",
        effect: "The pattern library — 54 primitives, 62 atoms, 31 templates",
        order: [s("/codebase"), p("GitHub"), w("org-refs")],
        steps: [
          "Search local /Users/abdout/codebase first",
          "Check src/components/ then __registry__/ then src/registry/",
          "Fallback to GitHub MCP: databayt/codebase",
        ],
        connects: ["from shadcn", "clone"],
        depends: [],
      },
      {
        name: "from shadcn",
        effect: "shadcn/ui fork — refined for Databayt",
        order: [f("shadcn"), p("shadcn"), w("org-refs"), s("/shadcn")],
        steps: [
          "Search shadcn registry via MCP",
          "View component details",
          "Install to src/components/ui/",
        ],
        connects: ["from codebase", "from radix"],
        depends: [],
      },
      {
        name: "from radix",
        effect: "Radix primitives — the raw building blocks",
        order: [f("shadcn"), p("shadcn"), w("org-refs")],
        steps: [
          "Reference Radix primitives",
          "Dialog.Root, DropdownMenu.Root, etc.",
        ],
        connects: ["from shadcn", "shadcn"],
        depends: [],
      },
      {
        name: "like hogwarts",
        effect: "Education SaaS — multi-tenant, LMS, billing",
        order: [
          f("hogwarts"),
          f("architecture"),
          f("prisma"),
          p("GitHub"),
          w("org-refs"),
        ],
        steps: [
          "Multi-tenant (schoolId)",
          "Subdomain routing",
          "RBAC per school",
          "Stripe billing",
          "LMS/SIS schemas",
        ],
        connects: ["like souq", "auth", "prisma"],
        depends: [],
      },
      {
        name: "like souq",
        effect: "Marketplace — vendors, carts, products",
        order: [f("souq"), f("architecture"), p("GitHub"), w("org-refs")],
        steps: [
          "Multi-vendor",
          "Redux cart",
          "Product catalog",
          "Order management",
          "Category trees",
        ],
        connects: ["like hogwarts", "like mkan"],
        depends: [],
      },
      {
        name: "like mkan",
        effect: "Rental platform — listings, bookings, search",
        order: [f("mkan"), f("architecture"), p("GitHub"), w("org-refs")],
        steps: [
          "Property listings",
          "Booking system",
          "Date conflict checks",
          "Availability calendar",
          "Search/filters",
        ],
        connects: ["like souq", "like shifa"],
        depends: [],
      },
      {
        name: "like shifa",
        effect: "Medical system — appointments, patient records",
        order: [f("shifa"), f("architecture"), p("GitHub"), w("org-refs")],
        steps: [
          "Patient model",
          "Appointment system",
          "Doctor scheduling",
          "Medical records",
          "Prescriptions",
        ],
        connects: ["like mkan", "like hogwarts"],
        depends: [],
      },
      {
        name: "like sijillee",
        effect:
          "Sijillee — repo pending; context lives in the CRM workspace + catalog only",
        order: [m("memory/repositories.json")],
        steps: [
          "Read the sijillee entry in memory/repositories.json",
          "No GitHub repo yet — skip clone and code search",
          "Pull product context from the CRM workspace + catalog",
          "Borrow the nearest patterns from hogwarts until the repo lands",
        ],
        connects: ["like moallimee", "like hogwarts"],
        depends: [],
      },
      {
        name: "like moallimee",
        effect:
          "Moallimee — repo pending; context lives in the CRM workspace + catalog only",
        order: [m("memory/repositories.json")],
        steps: [
          "Read the moallimee entry in memory/repositories.json",
          "No GitHub repo yet — skip clone and code search",
          "Pull product context from the CRM workspace + catalog",
          "Borrow the nearest patterns from hogwarts until the repo lands",
        ],
        connects: ["like sijillee", "like hogwarts"],
        depends: [],
      },
    ],
  },
  {
    id: "unforgivable",
    number: "XV",
    name: "The Unforgivable Commands",
    subtitle: "Forbidden by the engine",
    description:
      "Denied by settings.json. No agent, skill, or charm can override them. Some magic cannot be undone.",
    quote: "The Ministry had its reasons. So does Kun.",
    spells: [
      {
        name: "rm -rf *",
        effect: "Catastrophic deletion — the Avada Kedavra of filesystems",
        order: [w("deny: settings.json")],
        steps: [
          "Blocked by deny rule in settings.json",
          "No override possible",
        ],
        connects: [],
        depends: [],
      },
      {
        name: "prisma migrate reset",
        effect: "Wipes entire database — every table, every record",
        order: [w("deny: settings.json")],
        steps: ["Blocked by deny rule", "Use prisma migrate dev instead"],
        connects: [],
        depends: [],
      },
      {
        name: "prisma db push --accept-data-loss",
        effect: "Accepts data loss",
        order: [w("deny: settings.json")],
        steps: ["Blocked by deny rule", "Never accept data loss"],
        connects: [],
        depends: [],
      },
      {
        name: "DROP TABLE",
        effect: "Destroy table via Neon MCP",
        order: [w("deny: settings.json")],
        steps: ["Blocked even through MCP portals"],
        connects: [],
        depends: [],
      },
      {
        name: "git push --force main",
        effect: "Overwrite shared history",
        order: [w("convention")],
        steps: [
          "Convention enforced, not deny rule",
          "Overwrites upstream work",
        ],
        connects: [],
        depends: [],
      },
    ],
  },
  {
    id: "auror-office",
    number: "16",
    name: "The Auror Office",
    subtitle: "One keyword, one quality dimension",
    description:
      "The niche inspectors. Each spell checks exactly one dimension of quality — six through the browser, six through the code, two deep, two comparative. The quality familiar routes them all; handover casts them together.",
    quote: "handover /admission/new — twelve inspections, one verdict table.",
    spells: [
      {
        name: "see",
        effect: "Visual check — page loads, layout holds, content renders",
        order: [f("quality"), p("Browser")],
        steps: [
          "Navigate to the URL and screenshot",
          "Verify the page loads — no blank or broken sections",
          "Check layout, spacing, and content render as intended",
          "Verdict: PASS / WARN / FAIL with what to fix",
        ],
        connects: ["responsive", "mirror", "handover"],
        depends: [],
      },
      {
        name: "flow",
        effect:
          "Interactive check — click, type, submit through the user journey",
        order: [f("quality"), p("Browser")],
        steps: [
          "Walk the journey — click, type, submit",
          "Verify navigation and form submissions land",
          "Confirm success and error states surface",
          "Verdict names the exact step that broke",
        ],
        connects: ["debug", "see", "handover"],
        depends: [],
      },
      {
        name: "debug",
        effect: "Error check — console, network, uncaught exceptions",
        order: [f("quality"), p("Browser")],
        steps: [
          "Open the route via the browser MCP",
          "Collect console errors and warnings",
          "Inspect network requests for failures",
          "Report zero-error PASS or list each exception with its source",
        ],
        connects: ["flow", "handover"],
        depends: [],
      },
      {
        name: "responsive",
        effect: "Layout check at mobile 375, tablet 768, desktop 1440",
        order: [f("quality"), p("Browser")],
        steps: [
          "Resize to 375, 768, and 1440",
          "Screenshot each breakpoint",
          "Check overflow, wrapping, and contested space",
          "Verdict per breakpoint",
        ],
        connects: ["see", "handover"],
        depends: [],
      },
      {
        name: "lang",
        effect: "Language check — RTL, LTR, translation completeness",
        order: [f("quality"), p("Browser")],
        steps: [
          "Load the route in both ar and en locales",
          "Check RTL mirroring — direction, logical properties",
          "Scan for hardcoded strings missing from dictionaries",
          "List every untranslated string in the verdict",
        ],
        connects: ["see", "handover"],
        depends: [],
      },
      {
        name: "fast",
        effect: "Speed check — quick Core Web Vitals health",
        order: [f("quality"), p("Browser")],
        steps: [
          "Load the page and sample Core Web Vitals",
          "Check LCP, CLS, INP against budget",
          "Flag oversized payloads and blocking requests",
          "PASS, or hand the deep work to trace",
        ],
        connects: ["trace", "handover"],
        depends: [],
      },
      {
        name: "guard",
        effect: "Security check — auth, validation, tenant scope",
        order: [
          f("quality"),
          w("rules/authjs"),
          w("rules/prisma-6"),
          w("rules/s3"),
        ],
        steps: [
          "Read the route's layout, actions, and queries",
          "Verify auth guard at the boundary + per-action authz",
          "Verify Zod validation and tenant scoping on every query",
          "Check S3 access uses presigned URLs via CloudFront",
          "Cite each finding as rule-id (severity)",
        ],
        connects: ["stack", "handover"],
        depends: [],
      },
      {
        name: "architecture",
        effect: "Architecture check — mirror pattern, boundaries, data flow",
        order: [f("quality"), w("rules/next-16")],
        steps: [
          "Trace the route's data flow from page to query",
          "Verify mirror pattern and server/client boundaries",
          "Hunt sequential fetch waterfalls",
          "Cite each finding as rule-id (severity)",
        ],
        connects: ["structure", "pattern", "handover"],
        depends: [],
      },
      {
        name: "structure",
        effect: "File check — naming, directory, placement",
        order: [f("quality")],
        steps: [
          "Map the block's files against the mirror-pattern layout",
          "Check naming conventions and directory placement",
          "Flag each misplaced or misnamed file with its correct location",
        ],
        connects: ["architecture", "handover"],
        depends: [],
      },
      {
        name: "pattern",
        effect:
          "Convention check — page, actions, form against the canonical cards",
        order: [f("quality"), w("rules/next-16"), w("rules/react-19")],
        steps: [
          "Load the matching pattern cards",
          "Compare page, actions, and form to the canonical triplet",
          "Check revalidatePath/revalidateTag after every write",
          "Cite drift as rule-id (severity)",
        ],
        connects: ["design", "architecture", "handover"],
        depends: [],
      },
      {
        name: "design",
        effect:
          "Component check — ui/atom/template hierarchy and token discipline",
        order: [f("quality"), w("rules/tailwind-v4")],
        steps: [
          "Check ui/atom/template hierarchy usage",
          "Verify tokens — OKLCH colors, no hardcoded values",
          "Verify logical properties for RTL",
          "Cite each finding as rule-id (severity)",
        ],
        connects: ["pattern", "handover"],
        depends: [],
      },
      {
        name: "stack",
        effect:
          "Technology check — versions, imports, deprecated APIs across every rule domain",
        order: [
          f("quality"),
          w("rules/react-perf"),
          w("rules/react-19"),
          w("rules/next-16"),
          w("rules/typescript-strict"),
          w("rules/tailwind-v4"),
          w("rules/prisma-6"),
          w("rules/authjs"),
          w("rules/neon"),
          w("rules/s3"),
        ],
        steps: [
          "Scan imports for deprecated APIs and wrong versions",
          "Check React 19 / Next 16 / Prisma 6 / Tailwind 4 idioms",
          "Sweep all nine rule domains",
          "Cite each hit as rule-id (severity)",
        ],
        connects: ["guard", "handover"],
        depends: [],
      },
      {
        name: "trace",
        effect:
          "Deep performance investigation — find the bottleneck and fix it",
        order: [f("quality"), p("Browser")],
        steps: [
          "Record a performance trace on the slow route",
          "Isolate the bottleneck — query, waterfall, bundle, or render",
          "Fix it",
          "Re-trace to prove the gain",
        ],
        connects: ["fast", "efficient", "handover"],
        depends: [],
      },
      {
        name: "efficient",
        effect: "Code efficiency — cut duplicate work and reduce API calls",
        order: [f("quality")],
        steps: [
          "Count API calls and queries per interaction",
          "Find duplicate fetches and overfetching",
          "Propose the reduction — dedup, batch, select, cache",
        ],
        connects: ["trace", "handover"],
        depends: [],
      },
      {
        name: "mirror",
        effect: "Compare Figma design against the live implementation",
        order: [f("quality"), p("Figma"), p("Browser")],
        steps: [
          "Pull the Figma frame — screenshot + design context",
          "Screenshot the implementation at the same size",
          "Diff spacing, type, color, and structure",
          "Report each divergence — a human judges intent",
        ],
        connects: ["diff", "see", "handover"],
        depends: [],
      },
      {
        name: "diff",
        effect: "Compare URL against URL — visual divergence report",
        order: [f("quality"), p("Browser")],
        steps: [
          "Screenshot both URLs at the same breakpoints",
          "Diff layout, spacing, color, and copy",
          "Report each divergence side by side",
        ],
        connects: ["mirror", "handover"],
        depends: [],
      },
    ],
  },
  {
    id: "ministry",
    number: "17",
    name: "The Ministry of Magic",
    subtitle: "Operations and intelligence",
    description:
      "The spells that keep the company running and learning — weekly cadence, production watch, incident response, credential vaults, and the intelligence that extracts the org's own patterns from its history.",
    quote:
      "monitor watches production while weekly plans the week — the Ministry never sleeps.",
    spells: [
      {
        name: "captain",
        effect:
          "CEO brain — synthesize identity + state + journal, surface the next action",
        order: [f("business"), s("/captain")],
        steps: [
          "Read identity (CONSTITUTION, NORTH-STAR, CANON) + current state",
          "Weigh options against the drive — cash flow first",
          "Surface the one next action with its line to revenue",
          "Escalate to Abdout only on genuine gates",
        ],
        connects: ["weekly", "canon"],
        depends: [],
      },
      {
        name: "weekly",
        effect:
          "The captain's cadence — Monday plan, Wednesday check, Friday review",
        order: [f("business"), s("/weekly")],
        steps: [
          "Monday: allocate the week — people, priorities, value-at-stake",
          "Wednesday: check progress against the plan",
          "Friday: review, coach, rotate a canon principle",
          "Archive the cycle",
        ],
        connects: ["health", "monitor", "canon"],
        depends: [],
      },
      {
        name: "monitor",
        effect: "Deployments, costs, and uptime across every databayt product",
        order: [f("ops"), p("Vercel"), s("/monitor")],
        steps: [
          "Check Vercel deployment status for all products",
          "Sample production URLs for uptime",
          "Sum API + infra spend against budget",
          "Escalate anything red to incident",
        ],
        connects: ["incident", "weekly"],
        depends: [],
      },
      {
        name: "domains",
        effect:
          "Every domain renewed and every inbox reachable — expiry, auto-renew, nameservers, MX/SPF/DKIM/DMARC, hi@/sales@",
        order: [f("ops"), p("Cloudflare"), s("/domains")],
        steps: [
          "Probe registry expiry + status (RDAP / whois)",
          "Compare live DNS to the cf/domains.json baseline",
          "RCPT-probe hi@/sales@ weekly from the Mac",
          "Open or update one issue per unhealthy domain with the spell to fix it",
        ],
        connects: ["monitor", "cloudflare", "incident"],
        depends: [],
      },
      {
        name: "incident",
        effect:
          "Production incident response — classify, diagnose, fix, postmortem",
        order: [f("ops"), p("Sentry"), s("/incident")],
        steps: [
          "Classify severity — P0 drop-everything to P3",
          "Pull Sentry traces + Vercel logs to diagnose",
          "Fix or roll back, verify recovery",
          "Write the postmortem on a GitHub issue",
        ],
        connects: ["monitor", "report"],
        depends: [],
      },
      {
        name: "issue",
        effect:
          "File a tracked GitHub issue in the right repo — labels, body, Slack ping",
        order: [p("GitHub"), s("/issue")],
        steps: [
          "Resolve the right databayt repo",
          "Compose Context / Action / Verification body",
          "Apply priority + type + scope labels",
          "Notify #dev via the slack MCP",
        ],
        connects: ["idea", "report"],
        depends: [],
      },
      {
        name: "keychain",
        effect:
          "Secrets in the OS keychain — store, read, inject, list API keys",
        order: [s("/keychain")],
        steps: [
          "set: store a key from stdin",
          "has/list: check which keys exist (names only)",
          "env: run a command with the secrets injected",
          "export: surface keys for shell env wiring",
        ],
        connects: ["monitor"],
        depends: [],
      },
      {
        name: "account",
        effect:
          "One door for accounts, keys and pages — sign up, log in, connect, share, renew",
        order: [s("/account"), p("chrome-devtools")],
        steps: [
          "Check the account ledger; existing account -> login, else sign up (recipe: account.mjs plan <id>)",
          "Sign up in the vault Chrome with the org alias or Keychain identity",
          "Confirm the email via mail-code.sh (hotmail) or the Gmail MCP",
          "Finish the errand, store secrets in the Keychain from stdin, deliver to the repo .env",
          "Stop only at CAPTCHA, SMS code, payment, KYC; record the ledger row",
        ],
        connects: ["keychain"],
        depends: [],
      },
      {
        name: "disk",
        effect:
          "The Mac's disk — tiered prune by free space, repos at risk, archive proposals",
        order: [s("/disk")],
        steps: [
          "status: free GB, tier, top eaters, repos GitHub lacks, archive proposals",
          "clean: tier by free space (prune, aggressive, critical on this Mac only)",
          "dry-run first when unsure; nothing deleted",
          "Proposals and vault archive/restore only on Abdout's yes",
        ],
        connects: ["health"],
        depends: [],
      },
      {
        name: "health",
        effect: "Config health across the team + engine drift check",
        order: [s("/health")],
        steps: [
          "Run health.sh — MCP, hooks, skills, agents",
          "Diff reality against engine.json counts and model refs",
          "Warn on doc rot — drift is warn-only, never a gate",
          "Report per-teammate config status",
        ],
        connects: ["drift", "weekly"],
        depends: [],
      },
      {
        name: "sync",
        effect: "Self-update the engine — release feeds → diff → adopt → stamp",
        order: [s("/sync")],
        steps: [
          "Read the four tier feeds: anthropic 7d, stack + services 14d, practice 30d",
          "Diff findings against the engine",
          "Adopt mechanical wins; propose the rest",
          "Stamp sync dates in engine.json; log adoptions in CONFIG-BENCHMARK",
        ],
        connects: ["health", "drift", "weekly"],
        depends: [],
      },
      {
        name: "learn",
        effect:
          "Extract organizational patterns and conventions from repos + history",
        order: [f("learn"), s("/learn")],
        steps: [
          "Scan git history across the databayt repos",
          "Extract patterns, conventions, and team dynamics",
          "Write findings to memory for reuse",
          "Feed the conventions, patterns, and drift surfaces",
        ],
        connects: ["conventions", "patterns", "drift", "analyze"],
        depends: [],
      },
      {
        name: "conventions",
        effect:
          "Alias of learn — surface the org's coding conventions on demand",
        order: [f("learn")],
        steps: [
          "Route to the learn surface",
          "Filter for naming, structure, and style conventions",
          "Answer with examples from real repos",
        ],
        connects: ["learn"],
        depends: [],
      },
      {
        name: "patterns",
        effect:
          "Alias of learn — list the recurring patterns across the org's repos",
        order: [f("learn")],
        steps: [
          "Route to the learn surface",
          "Rank patterns by adoption across repos",
          "Point to the canonical card when one exists",
        ],
        connects: ["learn", "pattern"],
        depends: [],
      },
      {
        name: "drift",
        effect:
          "Alias of the learn/health surface — spot config and docs drifting from reality",
        order: [f("learn")],
        steps: [
          "Route to the learn/health surface",
          "Diff engine.json against repo reality and docs",
          "List each drifted count, model ref, or stale doc",
        ],
        connects: ["learn", "health"],
        depends: [],
      },
      {
        name: "economy",
        effect:
          "Token economy — audit the Max pool, delegate model × effort × product lane",
        order: [s("/economy")],
        steps: [
          "Measure: always-loaded config size, MCP surface, fleet effort drift; point at /usage + /context",
          "Route: off-pool lanes (a/h) first, then chat/Cowork for think-work, Code for build only",
          "Delegate: lowest adequate model tier + effort; subagents swallow verbose output",
          "Apply mechanical wins; propose posture changes (MCP trim, CLAUDE.md diet) to Abdout",
        ],
        connects: ["health", "sync", "captain"],
        depends: [],
      },
      {
        name: "dispatch",
        effect:
          "One door: route the work to the right repo, block, lane, model and effort — then record it",
        order: [m("content/docs/interconnection.mdx"), f("orchestration")],
        steps: [
          "Read the <kun-route> hint (or run resolve.mjs) — the place",
          "Pick the lane from engine.json → lanes — the who, model and effort",
          "Long or recurring work goes through kun-claude.sh — the receipt",
          "Read ~/.claude/state/aware.md before asking what is happening",
        ],
        connects: ["aware", "captain"],
        depends: [],
      },
      {
        name: "aware",
        effect:
          "Everything happening now — jobs, disk, spend, queue, CI, Hermes, active sessions — zero tokens",
        order: [m(".claude/scripts/aware.mjs")],
        steps: [
          "node ~/kun/.claude/scripts/aware.mjs (refreshes when stale)",
          "Alerts fire once per transition; the brief at session start is silent when green",
        ],
        connects: ["dispatch", "health", "monitor"],
        depends: [],
      },
      {
        name: "provision",
        effect:
          "Take a computer to 100% readiness and keep it there — check, auto-fix, update, hand human steps to a person",
        order: [f("ops"), s("/provision")],
        steps: [
          "provision.mjs --check — every applicable readiness step, concurrency 4",
          "--complete — onboarding delta, auto fixes, re-check up to 3 passes",
          "--maintain — due updates; non-auto ones reported as update-available",
          "Agent heals what remains within the guardrails, stops on human steps",
          "One receipt: fixed, remains, who must act",
        ],
        connects: ["health", "aware"],
        depends: [],
      },
    ],
  },
  {
    id: "pensieve",
    number: "18",
    name: "The Pensieve",
    subtitle: "Judgment and conversion",
    description:
      "Dip into stored wisdom, then act on it. canon pulls the right CEO book into a live decision; decide journals it; premortem stress-tests it; convert distills any file or URL into Markdown. The social lane runs alongside: calendar picks the slot, draft writes it Arabic-first, higgs renders the media, approve gates it, publish delivers it, measure reads the numbers back.",
    quote:
      '"should we build it?" — the Pensieve surfaces The Lean Startup before you finish the sentence.',
    spells: [
      {
        name: "canon",
        effect:
          "Surface the right book + one operating move for a business or leadership decision — passive, no slash needed",
        order: [f("business"), m("docs/CANON.md")],
        steps: [
          "Detect the decision type in natural conversation — hiring, pricing, positioning, runway, build-or-not",
          "Map it via the retrieval index to one of the 10 books",
          "Surface one book + one operating move, grounded in principle #N",
          "Keep it brief; skip trivial or purely technical choices",
        ],
        connects: ["weekly"],
        depends: [],
      },
      {
        name: "decide",
        effect:
          "Decision journal — Type 1/2 classification, premortem, expected outcome, review date",
        order: [f("business"), s("/decide")],
        steps: [
          "Classify: Type 1 (one-way door) or Type 2 (reversible)",
          "Run the premortem on Type 1 decisions",
          "Record expected outcome + reviewed-by date",
          "File the journal entry",
        ],
        connects: ["premortem", "canon"],
        depends: [],
      },
      {
        name: "premortem",
        effect:
          "Klein premortem — assume it failed, write the story, surface the risks",
        order: [f("business"), s("/premortem")],
        steps: [
          "Assume the decision failed spectacularly",
          "Write the failure story backwards",
          "Extract the risks the optimism hid",
          "Feed them into the decision journal",
        ],
        connects: ["decide"],
        depends: [],
      },
      {
        name: "convert",
        effect: "File or URL to Markdown — PDF, Office, images, audio, web",
        order: [p("MarkItDown"), s("/convert")],
        steps: [
          "Detect the source — local file or URL",
          "Convert via the MarkItDown MCP",
          "Return clean Markdown ready for docs or memory",
        ],
        connects: ["docs"],
        depends: [],
      },
      {
        name: "md",
        effect:
          "The house standard for machine-produced Markdown — the schema, the RTL rules, and grading by agreement instead of volume",
        order: [s("/md")],
        steps: [
          "Judge a conversion by re-reading a sample with a fresh, blind agent and diffing on six axes, never by character count",
          "Read the failure classes before the mean — ordering is noise, invented prose is disqualifying, a Markdown table on a diagram is a structure error",
          "Write or repair the transcription contract: transcribe don't correct, never guess, figures are content, a table is a grid",
          "Record provenance, the sample, the classes and known issues in the front matter",
        ],
        connects: ["textbook", "agreement", "convert", "docs"],
        depends: [],
      },
      {
        name: "textbook",
        effect:
          "Every curriculum textbook.pdf gets a Markdown twin by VISION transcription, verified by a blind second read on text and structure, adjudicated against the scan, and benchmarked on the hardest pages",
        order: [s("/textbook"), f("transcribe"), f("adjudicate"), s("/md")],
        steps: [
          "Render pages/<N>.webp and template pages-md/_CONTRACT.md from structure.json plus the presets of the subject's kind",
          "Fan out 8 pages per transcribe agent (sonnet); each writes pages-md/<N>.md and returns one line; maxPages makes a run resumable",
          "Assemble, lint with the reader's grammar, re-read a random + risk sample blind (opus), score six axes, class every page",
          "Adjudicate every queued page against the scan and native crops (opus); reverse mirrored tables; teach the contract",
          "Persist the grade and the measured record; land.sh publishes when the catalog twin gate passes",
        ],
        connects: [
          "adjudicate",
          "agreement",
          "contract",
          "convert",
          "docs",
          "land the twin",
          "md",
          "textbook bench",
          "textbook loop",
          "textbook status",
          "transcribe",
        ],
        depends: ["md"],
      },
      {
        name: "contract",
        effect:
          "The per-book transcription contract — headings from structure.json, language and direction, and the named do-not-repair cases the adjudicator appends",
        order: [s("/textbook")],
        steps: [
          "textbook-contract.py <book> templates pages-md/_CONTRACT.md from structure.json",
          "Every transcriber and adjudicator reads it first — it is authoritative",
          "--observe appends a named case to the observed section; that is how a systematic defect is fixed",
        ],
        connects: ["textbook", "transcribe", "adjudicate", "md"],
        depends: ["textbook"],
      },
      {
        name: "transcribe",
        effect:
          "Read one page image, write one Markdown file, exactly as printed — never correcting, never guessing, blind when told",
        order: [f("transcribe"), s("/textbook")],
        steps: [
          "Read the contract, then the image, then write pages-md/<N>.md — one page at a time",
          "Tables are ruled or shaded grids only; diagram labels are printed words only; no caption is composed",
          "Return one status line; the run transcript is audited for blind reads that peeked",
        ],
        connects: ["textbook", "contract", "agreement", "adjudicate"],
        depends: ["contract"],
      },
      {
        name: "agreement",
        effect:
          "Grade a transcription by a blind second read on six axes — sequence, words, numerals, Latin, labels, structure — and class every page",
        order: [s("/md"), s("/textbook")],
        steps: [
          "md-agreement.py --sample picks a random sample plus the lint's risk pages",
          "A fresh agent re-reads them blind into pages-md-audit/",
          "--score reports seq/bow/num/lat/labels/struct per page and a repair queue by class",
          "The headline is the random sample only",
        ],
        connects: ["md", "textbook", "adjudicate", "textbook bench"],
        depends: ["transcribe"],
      },
      {
        name: "adjudicate",
        effect:
          "Settle every disagreement against the scan and its native-density crops, repair the page, record the verdict, teach the contract the case",
        order: [f("adjudicate"), s("/textbook")],
        steps: [
          "textbook-crop.py zoom renders each figure at native density; right crops decide table direction",
          "The adjudicate agent reads image, crops, both reads and the hunks; chooses A, B or the illegible marker — never a third reading",
          "Writes the repaired page and pages-md-verify/<N>.json; printed errors become contract observations",
          "md-table-direction.py --fix reverses only the tables the crops proved mirrored",
        ],
        connects: ["textbook", "agreement", "contract", "transcribe"],
        depends: ["agreement"],
      },
      {
        name: "textbook bench",
        effect:
          "Score the pipeline — contract × agent × model — on the benchmark corpus of the hardest pages against objective assertions, and persist the trend",
        order: [
          s("/textbook"),
          f("transcribe"),
          m(".claude/memory/textbook-scores.json"),
        ],
        steps: [
          "textbook-bench.py propose seeds cases from two reads; gold mode adjudicates the disputes; freeze hashes the gold",
          "The textbook-bench workflow blind-transcribes the corpus into bench-runs/<label>/",
          "score checks every assertion — traps, numerals, Latin, label sets, table direction, noTable, illegible discipline — per class and per kind",
          "audit-textbook-run.mjs must be CLEAN or the entry is persisted invalid",
        ],
        connects: ["textbook", "agreement", "bench", "md"],
        depends: ["textbook"],
      },
      {
        name: "textbook status",
        effect:
          "Every subject's two textbook URLs — textbook.pdf and textbook.md at cdn.databayt.org/catalog/<cur>/<grade>/<subject>/ — checked live, with extraction, agreement and the twin gate",
        order: [s("/textbook")],
        steps: [
          "cd ~/catalog && pnpm twins <cur> --grade <g> --cdn",
          "Both URLs per subject answer 200; the live .md matches the repo (md drift 0)",
          "Extraction, agreement, pages-md count and the twin gate per subject — the loop's work queue",
          "Writes .work/twins/<cur>-<g>.json for the loop's picker",
        ],
        connects: ["textbook", "textbook loop", "land the twin"],
        depends: ["textbook"],
      },
      {
        name: "textbook loop",
        effect:
          "Every night the next unverified textbook moves one step — staged, transcribed in capped resumable runs, verified, adjudicated — and is published the moment it passes the twin gate",
        order: [
          s("/textbook"),
          f("transcribe"),
          f("adjudicate"),
          m(".claude/memory/textbook-scores.json"),
        ],
        steps: [
          "Sense with pnpm twins --cdn; pick a book in progress, else OCR before text-layer, fewer pages first",
          "claude -p runs the textbook workflow capped at engine.json textbook.loop.pages_per_tick new pages",
          "A complete book is verified on a 24-page blind sample and adjudicated in the same run",
          "land.sh publishes when the twin gate passes; one comment on the tracking issue",
          "Sundays: textbook-contract.py --promote proposes cross-book preset clauses",
        ],
        connects: [
          "textbook",
          "textbook status",
          "land the twin",
          "textbook bench",
          "contract",
        ],
        depends: ["textbook"],
      },
      {
        name: "land the twin",
        effect:
          "A finished twin moves from the catalog's staging area into the catalog and onto the CDN — only if the twin gate passes, reverted otherwise, zero tokens",
        order: [s("/textbook")],
        steps: [
          "Ready: every page on disk, a persisted non-partial run, the same PDF (sourceMd5)",
          "Copy pages-md and textbook.md; assets lock, validate, index",
          "The catalog twin gate decides — fail reverts, nothing published",
          "publish:cdn <cur> --apply, commit and push on main",
        ],
        connects: ["textbook", "textbook status", "textbook loop"],
        depends: ["textbook"],
      },
      {
        name: "تحويل الكتب",
        effect:
          "Arabic for 'convert the textbooks' — every curriculum textbook.pdf becomes a verified Markdown twin at its predictable URL (the textbook pipeline, then the nightly loop)",
        order: [s("/textbook"), f("transcribe"), f("adjudicate")],
        steps: [
          "Same pipeline as `textbook`: vision transcription, blind re-read by a second model, adjudication against the scan",
          "`textbook status` shows both URLs and the twin gate per subject",
          "`textbook loop` keeps converting nightly and publishes what passes the gate",
        ],
        connects: ["textbook", "textbook status", "textbook loop"],
        depends: ["textbook"],
      },
      {
        name: "calendar",
        effect:
          "Plan the content calendar — which brand publishes what, on which day, and what slipped",
        order: [f("marketing"), s("/calendar")],
        steps: [
          "Read strategy cadence + growth pillars, then each brand's page under content/docs/social/",
          "The recurring calendar IS content/social/pillars.json — the Monday seeder rotates it into the draft queue, and /social/calendar renders it live: this week's picks highlighted, a queue chip per brief, Queue-now files an ask on the spot",
          "Diff the previous period's plan against what actually shipped (SocialPiece + SocialVariant)",
          "Allocate one idea per slot — brand, topic, channel set (distribution only), owner",
          "Reschedule or explicitly drop every slipped slot; never silently",
          "Emit the dated markdown calendar and name the gaps",
        ],
        connects: ["social", "draft", "weekly", "measure"],
        depends: [],
      },
      {
        name: "draft",
        effect:
          "Write the FULL draft — copy (Arabic crafted first, English mirrored, UTM on every link) and/or its media set",
        order: [f("marketing"), s("/draft")],
        steps: [
          "Resolve the brand against PRODUCT_IDS (accepts both moallimee spellings)",
          "Read content/docs/brand.mdx voice doctrine + the brand's social page",
          "Resolve channels from DISTRIBUTION_CHANNELS — Slack is never a draft target",
          "Write the core piece Arabic-first, then adapt per channel: hook, length, hashtags, CTA",
          "Settle the media half: pick from library.json (the (library: id) hint wins), generate via /higgs or /carousel when nothing matches, or say text-only — queue mode passes cdnUrls with answer --media, never an invented URL",
          "UTM every link as utm_source=<channel>&utm_medium=social&utm_campaign=<brand>",
          "Run the moral gate — no invented metric, customer, price, or date; the answered full draft lands in the review queue on /social/publish",
        ],
        connects: [
          "social",
          "calendar",
          "media",
          "higgs",
          "approve",
          "carousel",
        ],
        depends: [],
      },
      {
        name: "higgs",
        effect:
          "Generate and edit photos and videos for databayt org ads/marketing via the Higgsfield CLI — zero-question recipes, brand kit pre-wired, batch-first",
        order: [p("Higgs"), s("/higgs")],
        steps: [
          "Preflight: account status; self-heal auth + workspace if needed",
          "Pick the recipe + model from the skill's verified defaults (never ask)",
          "Estimate free (generate cost / --cost-only / --enhance-only), then batch-generate with --json",
          "Parse .[].result_url, download to ~/Downloads/higgs/, deliver via SendUserFile with spend + balance",
          "Register in the library (higgs-library.mjs add … push), then attach the cdnUrl to the draft ask it answers: social-drafts.mjs attach <id> --media",
        ],
        connects: ["social", "draft", "media", "approve", "carousel"],
        depends: [],
      },
      {
        name: "media",
        effect:
          "The draft's media half — pick from the library or generate by lane, then attach to the draft; the showroom's Attach is the same move in the browser",
        order: [m("content/media/library.json"), s("/higgs")],
        steps: [
          "Pick before you generate: match library.json by the brief's (library: id) hint, else brand + assetType — a cdnUrl already paid for is free",
          "Generate only when nothing matches: text-free photography via /higgs, text-bearing formats via /carousel as a 1-slide deck",
          'Register the render (higgs-library.mjs add … push), then attach: node scripts/social-drafts.mjs attach <id> --media "url1,url2" — REPLACES the set',
          "Shapes delivery accepts: images and/or ONE video, max 10 — mixed image+video is refused by name before anything is sent",
          "In the Hub: the showroom's Attach fills the publish tray, and the review queue shows the full draft — copy beside its media — for the human yes",
        ],
        connects: ["draft", "showroom", "publish", "higgs", "carousel"],
        depends: [],
      },
      {
        name: "approve",
        effect:
          "The human gate — the review queue on /social/publish approves in-app, or a signed one-click link reaches a remote approver; either way it ends by stopping",
        order: [f("marketing"), s("/approve"), p("Slack")],
        steps: [
          "Assemble copy + media per channel, exactly as it will appear",
          "Pre-flight: Arabic glyphs, no text baked into a render, AI media labelled, consent for faces",
          "Primary lane — the review queue on /social/publish: load the next answered full draft, fine-tune, Approve (claims answered → consumed, then publishes now or schedules to the drain) or Dismiss",
          "Remote lane — stageForReview: one pending variant + one 12h signed link per channel (never /api/social/relay: it publishes immediately); staging retires the queue entry so no draft is approved twice",
          "STOP. Deliver the links and wait; the gate never times out into a publish",
          "Record the decision per channel — approved, held, dismissed, or rejected",
        ],
        connects: ["draft", "media", "higgs", "publish", "carousel"],
        depends: [],
      },
      {
        name: "publish",
        effect:
          "The review queue decides, the lanes deliver — approved full drafts drained where an API exists, copy-out where none does",
        order: [f("marketing"), s("/publish")],
        steps: [
          "/social/publish is a REVIEW QUEUE, not a composer: next-up draft, browse the rest, fine-tune, never create from blank",
          "Verify the gate — refuse without a recorded approval (request consumed), a pending variant with a live link, or a human yes in-session",
          "Partition by lane: DRAIN (telegram, facebook), HERMES (gateway pulls), MANUAL (whatsapp)",
          "Drain lane: Approve now, or approve-mode schedule / --at writes scheduled variants for /api/social/drain (~15 min, 3 retries)",
          "Media routes by shape: text · one photo · 2–10 album/carousel · one video; mixed kinds refused by name",
          "Manual lane: render the copy-out block for a human to forward; never mark it published",
          "Record externalId per channel, then log the slot back to /calendar",
        ],
        connects: ["approve", "media", "measure", "social", "calendar"],
        depends: ["approve"],
      },
      {
        name: "measure",
        effect:
          "Read the numbers back — platform reach and engagement plus UTM attribution, per post and per brand",
        order: [f("marketing"), s("/measure"), p("PostHog")],
        steps: [
          "Refresh via /api/social/metrics with the CRON_SECRET bearer, or read what is stored",
          "Read SocialMetric as a time series — latest row per variant plus the delta from the previous",
          "Name the channels with no metric lane instead of showing them as zero",
          "Surface metricsGaveUp rows, distinguishing a missing scope from a retired metric name",
          "Report UTM as tagged-but-not-yet-consumed; judge the strategy's kill criteria honestly",
        ],
        connects: ["publish", "calendar", "social", "analytics"],
        depends: ["publish"],
      },
      {
        name: "ad",
        effect:
          "Boost a published video post as a paid ad — budget, on/off, spend and reach, through kun",
        order: [f("marketing"), s("/ad")],
        steps: [
          "posts: pick an eligible published video post and its variant id",
          "add with whole dollars and 1-30 days (at most $50), then on only after Abdout's yes",
          "list/numbers read state, spend, reach and plays; off pauses at once",
          "Sudan is refused by Meta (#2641) — never work around it; never type card details",
        ],
        connects: ["measure", "publish"],
        depends: ["publish"],
      },
      {
        name: "social",
        effect:
          "One spell — calendar, draft, media, approve, publish, measure for a brand post. Eight distribution channels reach an audience; Slack is the one internal channel",
        order: [f("marketing"), s("/social")],
        steps: [
          "Pre-flight: resolve the brand and its wired DISTRIBUTION_CHANNELS; refuse Slack as a destination and say why",
          "Stage 1 /calendar — pick the slot from pillars.json (skipped when the topic arrived as an argument)",
          "Stage 2 /draft — the FULL draft: Arabic-first core piece, platform-native variants, and its media set",
          "Stage 3 media — pick from library.json first; generate only on a miss (/higgs text-free, /carousel text-bearing), then attach; a failure downgrades to a text post, it does not stop the chain",
          "Stage 4 /approve — HARD STOP. The review queue on /social/publish is the primary gate; a signed link covers a remote approver. No human yes, no publish, ever",
          "Stage 5 /publish — drain lane (now or scheduled), hermes lane, or a copy-out block for whatsapp",
          "Stage 6 /measure — deferred; numbers do not exist for an hour",
        ],
        connects: [
          "calendar",
          "draft",
          "media",
          "higgs",
          "approve",
          "publish",
          "measure",
          "carousel",
          "weekly",
        ],
        depends: [],
      },
      {
        name: "carousel",
        effect:
          "Multi-slide bilingual brand carousels — Claude writes the deck, the kun render route draws Anthropic-styled slides, Playwright captures exact platform sizes, a human approves before any channel sees it",
        order: [f("marketing"), s("/carousel"), p("Figma")],
        steps: [
          "Resolve brand + topic from content/docs/social/<brand>.mdx and brand.mdx (block-scoped decks read the block records)",
          "Write the bilingual deck (AR crafted first, never translated) into content/carousels/<brand>/<slug>.json — hook cover, one idea per slide, CTA close",
          "Render: pnpm carousel:render <brand>/<slug> — PNGs per language and size, PDF variant, per-channel captions with UTM",
          "Art-direct (optional): push templates to Figma (writes are quota-free) or the claude-design canvas; hosted Figma pulls respect the 6-read budget",
          "Stage for human approval — deliver slides + captions and STOP; no approval, no publish",
          "Answering a draft ask? Push the slides to the CDN and attach instead of posting: social-drafts.mjs attach <id> --media — the review queue takes the yes and the drain sends 2–10 images as one carousel",
          "After approval: Telegram album via scripts/post-to-telegram.mjs --media; IG/FB from the exported files; LinkedIn takes the PDF; log to the calendar",
        ],
        connects: [
          "social",
          "media",
          "higgs",
          "approve",
          "publish",
          "calendar",
        ],
        depends: [],
      },
      {
        name: "press",
        effect:
          "Print and e-book files — an HTML magazine or picture book becomes a press PDF with bleed, a printer's check and an EPUB",
        order: [s("/press"), f("media-qa")],
        steps: [
          "Read the project's brand kit and whether its pictures may be printed",
          "Plan the pages in fours, with the binding side",
          "Make the PDF with bleed, then the check: size, fonts, sharpness, ink to the edge",
          "Make the EPUB and run epubcheck",
          "media-qa reads every page: same faces, clear fold, no writing in pictures",
        ],
        connects: ["carousel", "media"],
        depends: [],
      },
      {
        name: "produce",
        effect:
          "The video factory — one engine, three lines (hogwarts, mkan, databayt); a request becomes a project, 14 stages chained over the existing skills, four human gates (script · look · version · publish), an approved master on the CDN video tier",
        order: [f("marketing"), s("/produce"), s("/edit")],
        steps: [
          "produce init — brand, category, subject → ID like hogwarts-intro-introduction-v001 and ~/media/_projects/<ID>/",
          "Research, brief, script (/draft) — script sign-off before any heavy stage",
          "Storyboard shot-list.json validated; real UI only for product claims, generated scenes marked illustrative",
          "Assets and visuals via /shoot /record /higgs /blender /carousel; audio and edit via /edit",
          "Render, then media-qa; QA must pass before approval",
          "Accepting the plan locks the 14 stages into 00-plan/; approve the exact version, then produce ship (CDN video/<brand>/<ID>/) — dry-run first",
          "Separate publish approval, then /publish and /facebook; one dept:video issue tracks it",
        ],
        connects: [
          "draft",
          "record",
          "shoot",
          "higgs",
          "blender",
          "carousel",
          "edit",
          "approve",
          "publish",
          "facebook",
          "social",
        ],
        depends: [],
      },
      {
        name: "shoot",
        effect:
          "Take still screenshots of real product pages and scripted end-to-end flows exactly as Abdout's 14in MacBook shows them at Chrome 125% — headless, auto demo login, filed in ~/media/<repo>/<flow|page>/ and published to cdn.databayt.org/<repo>/<route>/ (the CDN mirrors the app's routes)",
        order: [s("/shoot")],
        steps: [
          "Resolve scope — routes, or a flow file under shoot/flows/<repo>/ (write it once if missing)",
          "Run shoot.mjs — 1210x686 viewport at DPR 2.5, demo role picker login (admin default)",
          "Read every PNG, send the key shots, give the folder; clean up demo data a flow created",
          "Publish — publish.mjs --flow <flow> (or shoot --publish): CDN + product manifest under <flow>/<step>-<locale>, <flow>/video-<locale>",
        ],
        connects: ["record", "handover", "qa"],
        depends: [],
      },
      {
        name: "record",
        effect:
          "Screen-record demo videos of the REAL running product — login walls and email OTPs handled autonomously (Outlook desktop, Gmail), ad cuts of 15-45s, assets filed by repo/flow into ~/media/<repo>/<flow>/ and mirrored to Google Drive, re-records flagged when block source drifts",
        order: [
          f("record"),
          s("/record"),
          p("Browser"),
          h("session-media-stale"),
        ],
        steps: [
          "Resolve scope — a named flow, a block (routes from the repo's .claude/blocks.json), or one URL; default locale ar, capture en when bilingual",
          "Prep the frame: record.sh frame (Chrome 1512x982, infobar dismissed), fresh + alias identity per take, Do Not Disturb by hand",
          "Capture in segments: record.sh start → drive the browser → stop; fetch the OTP OFF camera (record.sh otp screenshots the Outlook desktop inbox — codes are 4 digits); assemble with ffmpeg concat",
          "File every asset: record.sh file <src> --repo --block --flow — lands as ~/media/<repo>/<flow>/<flow>[-<part>]-<locale> (the shoot grammar; same name = replaced) with the repo sha in the manifest",
          "Flows ship as ADS: record.sh adcut renders 15-45s (body sped to target, last seconds real-time); set-dress every on-camera page first and zoom the browser to 125%",
          "record.sh sync mirrors the library to My Drive/databayt/media (rsync → Finder lanes); the local library stays the truth",
          "Iterate: the session-media-stale hook and record.sh stale flag drifted blocks — a re-record replaces the take, trim with ffmpeg for fine-tunes",
        ],
        connects: ["shoot", "higgs", "media", "handover", "keychain", "docs"],
        depends: [],
      },
      {
        name: "edit",
        effect:
          "Edit video on this Mac with no API spend — transcript-driven cuts of raw footage (silences, fillers, retakes), Arabic captions burned in Thmanyah, HyperFrames motion graphics and title cards, demo takes wrapped with intro/outro, 9:16 reels",
        order: [s("/edit"), s("/video-use")],
        steps: [
          "Route by need — raw footage → video-use; motion graphics → HyperFrames plugin (/hyperframes:hyperframes); demo → shoot/record take + cards; reel → cut then reel.sh",
          "Transcribe locally (vu.sh transcribe_batch --language ar, mlx-whisper) and read takes_packed.md — never the video",
          "Confirm the strategy, write the EDL or composition, render a draft, verify cut points and a mid-frame",
          "Final render: one file per piece, overwritten; captions last; report loudness numbers; purge scratch (10 GiB disk floor)",
        ],
        connects: ["record", "shoot", "higgs", "carousel", "social"],
        depends: [],
      },
      {
        name: "filmcraft",
        effect:
          "Edit on a real timeline with FilmCraft — the free, agent-native non-linear editor that replaced Adobe: assemble clips, fill 9:16, Arabic titles, SRT captions, ducking, looks, export; headless by default, the desktop app on request",
        order: [s("/edit"), p("filmcraft")],
        steps: [
          "filmcraft.sh install if filmcraft-cli is missing or behind (verified download)",
          "One project per piece at ~/media/<repo>/<flow>/<flow>.fcproj: import → inspect ids → command_batch the edits",
          "render_frame at decision points and look; edit.undo what's wrong",
          "Export the MP4, then media.sh encode + qa-pack; open filmcraft.sh desktop only if Abdout wants to see the timeline",
        ],
        connects: ["edit", "rough cut", "captions", "reel", "higgs"],
        depends: [],
      },
      {
        name: "blender",
        effect:
          "Build and render 3D as code in Blender 5.x — flythroughs, product shots, logo stings, glTF from three.js — headless, CC0 assets, every uncertain API checked against Blender's official MCP",
        order: [s("/blender"), p("blender-lab"), p("blender")],
        steps: [
          "blender.sh install / install-lab if missing (verified downloads); look up any uncertain 5.x API in blender-lab first",
          "Scene as code in stages: kit/stage.py per stage → checkpoint .blend + 480p probe; look at every probe",
          "Final settings (EEVEE ray tracing, AgX, grade); check range, camera, free disk and mains power; then kit/render_chunks.sh",
          "Hand full.mp4 to /edit: assemble.mjs --deliver (sound, levels, QA)",
        ],
        connects: ["filmcraft", "edit", "motion graphic", "higgs"],
        depends: [],
      },
      {
        name: "rough cut",
        effect:
          "Cut raw footage by its transcript — silences, fillers, false starts and retakes out, word-boundary cuts with 30ms fades, loudness to -14 LUFS",
        order: [s("/edit"), s("/video-use")],
        steps: [
          "vu.sh transcribe_batch <dir> --language ar → pack_transcripts → read takes_packed.md (never the video)",
          "Propose the strategy (keep/cut per phrase, target length, aspect) and wait for a yes",
          "Write edit/edl.json → vu.sh render --draft, verify cut points with timeline_view → final render",
        ],
        connects: ["edit", "captions", "reel", "record"],
        depends: [],
      },
      {
        name: "captions",
        effect:
          "Burn Arabic captions into a cut — Thmanyah Sans on a padded dark box, built from the word transcript and applied LAST",
        order: [s("/edit"), s("/video-use")],
        steps: [
          "Transcribe locally (mlx-whisper) if not cached",
          "Fix Whisper's Arabic spelling slips in the transcript text before building subtitles",
          "vu.sh render <edl> --build-subtitles (or reel.sh --srt for vertical) and read a captioned frame",
        ],
        connects: ["edit", "rough cut", "reel"],
        depends: [],
      },
      {
        name: "title card",
        effect:
          "Animated Arabic title, intro or outro card — HyperFrames HTML + GSAP rendered to MP4 in the brand type (Thmanyah Serif Display, clay #e05638)",
        order: [s("/edit")],
        steps: [
          "Write the composition: per-element direction: rtl (never <html dir=rtl> — blank render), local @font-face",
          "hf.sh check until 0 errors (contrast + layout audits then actually run)",
          "hf.sh render → read a mid-frame PNG",
        ],
        connects: ["edit", "motion graphic", "shoot", "record"],
        depends: [],
      },
      {
        name: "motion graphic",
        effect:
          "Code-composed promo or explainer video — HyperFrames (Apache-2.0) via the /hyperframes:hyperframes router; free alternative to Remotion",
        order: [s("/edit")],
        steps: [
          "Brief → storyboard → composition with the brand kit from content/docs/media.mdx",
          "hf.sh preview --background for review, hf.sh check before any render",
          "hf.sh render once approved; one output file, overwritten",
        ],
        connects: ["edit", "title card", "carousel", "higgs"],
        depends: [],
      },
      {
        name: "مونتاج",
        effect:
          "Arabic for edit the video — routes to the edit lane: footage cuts, captions, cards, reels",
        order: [s("/edit")],
        steps: [
          "Ask which footage and which outcome (cut, captions, reel, card)",
          "Run the matching edit lane",
        ],
        connects: ["edit", "rough cut", "captions"],
        depends: [],
      },
      {
        name: "قص الفيديو",
        effect:
          "Arabic for cut the video — transcript-driven rough cut of real footage",
        order: [s("/edit"), s("/video-use")],
        steps: [
          "Transcribe locally, read the packed transcript",
          "Confirm the cut plan, render, verify cut points",
        ],
        connects: ["edit", "rough cut"],
        depends: [],
      },
      {
        name: "ترجمة الفيديو",
        effect:
          "Arabic for subtitle the video — burned Arabic captions from the local transcript",
        order: [s("/edit"), s("/video-use")],
        steps: [
          "Transcribe locally, correct the Arabic text",
          "Render with --build-subtitles, read a captioned frame",
        ],
        connects: ["edit", "captions"],
        depends: [],
      },
    ],
  },
  {
    id: "portraits",
    number: "19",
    name: "The Portrait Gallery",
    subtitle: "The media studio",
    description:
      "Hogwarts' portraits are images that live on the walls and answer when spoken to. The gallery holds the format vocabulary of the media studio: say the asset you need and the right lane runs — text-free photography through higgs, text-bearing formats through the carousel template lane (Thmanyah type, brand frame, exact platform sizes) — and everything generated or kept as reference is filed in the showroom at /social/media. The taxonomy lives in src/components/root/social/showroom/taxonomy.ts.",
    quote:
      '"hero image for hogwarts" — the frame is empty until you speak; then the portrait paints itself.',
    spells: [
      {
        name: "hero image",
        effect:
          "Text-free hero shot — nano_banana_pro at 16:9, minimal style block; the UI hero section is a different spell (conjuration's hero)",
        order: [p("Higgs"), s("/higgs")],
        steps: [
          "Library lookup first (free): node scripts/higgs-library.mjs lookup",
          "Estimate free, then generate text-free with the brand style block",
          "Register with --type hero, push to the serving origin",
          "Copy the URL into the showroom card or the composer's Media field",
        ],
        connects: ["higgs", "showroom", "social"],
        depends: [],
      },
      {
        name: "og image",
        effect:
          "Link-preview card — a 1-slide deck at 1200x630 on the template lane; type is HTML (Thmanyah), never AI raster",
        order: [s("/carousel")],
        steps: [
          "Write a 1-slide cover deck (landscape lays out as text + art row)",
          "pnpm carousel:render <brand>/<slug> --sizes 1200x630",
          "Visual-verify the PNG, then hand to /approve with the post",
        ],
        connects: ["carousel", "showroom", "approve"],
        depends: [],
      },
      {
        name: "banner",
        effect:
          "Event or page-header banner — template lane at 1200x630, brand frame and logo included",
        order: [s("/carousel")],
        steps: [
          "1-slide deck (cover or cta archetype) at 1200x630",
          "Render, verify, stage — the album floor does not apply to single cards",
        ],
        connects: ["carousel", "og image"],
        depends: [],
      },
      {
        name: "mockup",
        effect:
          "Interface mockup — higgs restyles a REAL product screenshot; UI text must come from a capture, never genAI type",
        order: [p("Higgs"), s("/higgs")],
        steps: [
          "Screenshot the real dashboard route first (the UI text source)",
          "product-photoshoot --mode restyle with the capture as reference",
          "Register with --type mockup; note the Interface Hero ad pillar uses this",
        ],
        connects: ["higgs", "showroom"],
        depends: [],
      },
      {
        name: "lifestyle",
        effect:
          "Lifestyle scene — product in a real-world moment, cinematic block, 4:5",
        order: [p("Higgs"), s("/higgs")],
        steps: [
          "Library lookup, then product-photoshoot --mode lifestyle_scene",
          "Batch variants in one command; register winners with --type lifestyle",
        ],
        connects: ["higgs", "showroom"],
        depends: [],
      },
      {
        name: "split-screen",
        effect:
          "Before/after comparative — the split archetype; labels live in HTML, imagery on art plates",
        order: [s("/carousel")],
        steps: [
          "Deck with a split slide: beforeLabel/afterLabel bilingual, optional art per pane",
          "Render at the target size; the Efficiency Split ad pillar is this spell",
        ],
        connects: ["carousel", "infographic"],
        depends: [],
      },
      {
        name: "reel",
        effect:
          "Vertical 9:16 clip — from real footage via /edit (reel.sh: 1080x1920@30, captions above the platform UI, free and local); AI-generated via higgs kling3_0_turbo, which at 0.7 credits PLANS and stops",
        order: [s("/edit"), p("Higgs"), s("/higgs")],
        steps: [
          "Footage exists? → /edit: cut it (rough cut), then reel.sh --mode pad (screen) or crop (talking head) with --srt",
          "No footage, AI clip wanted → state the cost honestly: video starts at 7.5 credits against a 0.7 balance",
          "Plan the AI clip image-first and stop — generation waits for a topped-up workspace",
        ],
        connects: ["edit", "higgs", "social"],
        depends: [],
      },
      {
        name: "infographic",
        effect:
          "Data-viz / feature-ecosystem card — stat, steps, or grid archetypes; numbers and labels are HTML, Arabic-safe",
        order: [s("/carousel")],
        steps: [
          "Pick the archetype: stat (one number), steps (how-to), grid (hub + module cells)",
          "The Feature Ecosystem ad pillar is a grid slide with 4-6 labelled cells",
          "Render, verify RTL type, stage",
        ],
        connects: ["carousel", "split-screen"],
        depends: [],
      },
      {
        name: "testimonial",
        effect:
          "Typography lockup of social proof — the quote archetype, Serif Display; REAL quotes only, never invented",
        order: [s("/carousel")],
        steps: [
          "Take the quote verbatim from a real client or the brand's own doctrine",
          "quote slide, clay or dark canvas; the Trust Anchor ad pillar is this spell",
        ],
        connects: ["carousel", "approve"],
        depends: [],
      },
      {
        name: "showroom",
        effect:
          "Browse and curate the media gallery — generated work and kept references, one grid at /social/media",
        order: [m("content/media/library.json"), s("/higgs")],
        steps: [
          "Generated side: library.json (higgs-library.mjs adds with --type)",
          "Reference side: references.json — source link + what-to-steal note; optional thumb under public/social/media/refs/",
          "Open kun.databayt.org/en/social/media — filter by collection, brand, type",
          "Attach fills the publish tray: the asset rides to /social/publish and becomes the draft's media half — no copy-pasting URLs",
        ],
        connects: ["higgs", "carousel", "media", "draft", "measure"],
        depends: [],
      },
    ],
  },
  {
    id: "owlery",
    number: "20",
    name: "The Owlery",
    subtitle: "Lead acquisition and outreach",
    description:
      "Hogwarts' owls carry post out and bring the reply back — which is the whole job here, and the reason this school is named for delivery rather than for discovery. Measured 2026-08-17, the CRM's 3,156 school leads break down as 176 contactable, 13 with a Facebook page, 32 with a website, and 2,935 that are an OpenStreetMap name and a map pin with no online handle at all. So automated enrichment caps at +45 rows and a full scrape run adds +15, while 131 tier-A/B schools are contactable and unworked today. Every spell here makes contact-gap analysis, enrichment and outreach the easy path and raw discovery a deliberate choice someone made out loud. Arabic forms are first-class — half this work is Arabic. Code lives in hogwarts/scripts/crm/ and mkan/scripts/crm/ (canonical); kun holds the routing and none of the scrapers.",
    quote:
      '"scrap facebook for hogwarts" — and the owl comes back with thirteen pages, not three thousand. Knowing that before you send it is the spell.',
    spells: [
      {
        name: "scrap",
        effect:
          "The umbrella — routes by argument, and with none it measures the contact gap first, because discovery is the low-yield lane here",
        order: [f("lead"), s("/scrape"), h("scrape-guard")],
        steps: [
          "No argument: run contact-gap.ts (read-only) and report the four lanes",
          "Name the yield of each option before choosing one — enrichment caps at +40, discovery adds +15",
          "Recommend the highest-yield move, which is almost always outreach on the 130 already contactable",
          "Dry-run first, --apply second; never write to Twenty by SQL",
        ],
        connects: ["contact gap", "leads", "enrich", "outreach"],
        depends: [],
      },
      {
        name: "scrape",
        effect:
          "The other spelling — same lane as `scrap`, which is how Abdout types it; both route here",
        order: [f("lead"), s("/scrape")],
        steps: ["Identical to `scrap` — see its steps"],
        connects: ["scrap"],
        depends: [],
      },
      {
        name: "contact gap",
        effect:
          "The measurement that governs everything: 176 contactable · 13 FB pages · 32 websites · 2,935 name-and-map-pin-only",
        order: [f("lead"), s("/scrape"), m("project_lead_engine")],
        steps: [
          "TWENTY_API_URL=http://localhost:3100 — never 3000, that is hogwarts' dev server",
          "Token from Keychain: security find-generic-password -s databayt-twenty -a <product> -w",
          "npx tsx scripts/crm/contact-gap.ts — read-only by design, it never writes",
          "Flag drift from the 2026-08-17 snapshot rather than quietly reusing it",
        ],
        connects: ["leads", "enrich", "pipeline health"],
        depends: [],
      },
      {
        name: "leads",
        effect:
          "The asset, not the backlog — 130 tier-A/B schools that are contactable and unworked right now",
        order: [f("lead"), s("/scrape"), m("reference_crm")],
        steps: [
          "Filter contactable AND (COLD|PROSPECT) AND tier A|B — that is the workable set",
          "Working it needs no scraping and no enrichment to start",
          "Hand to outreach drafting; personalization comes from Twenty, never from a scraped file",
        ],
        connects: ["prospect", "outreach", "contact gap"],
        depends: [],
      },
      {
        name: "prospect",
        effect:
          "Work one named school — read its tier, stage and next action from the CRM, then draft the move",
        order: [f("lead"), s("/scrape"), m("reference_crm")],
        steps: [
          "Look the company up over REST; never psql into a workspace schema",
          "Check nextActionAt — the digest surfaces overdue actions the pipeline forgot",
          "Log the touch as a Twenty Note so the next session sees it",
        ],
        connects: ["leads", "outreach"],
        depends: [],
      },
      {
        name: "enrich",
        effect:
          "Turn a signal into a contact — FB About tab plus website extract. The ceiling is +40 rows, measured, not hoped",
        order: [
          f("lead"),
          s("/scrape"),
          p("Chrome DevTools"),
          h("scrape-yield"),
        ],
        steps: [
          "Only the FB_PAGE (13) and WEBSITE (27) lanes have anything to work on",
          "MAP_ONLY rows carry no online handle — spend nothing on them; they need a directory or a human",
          "Normalize to E.164 and LABEL mobile vs landline — only 45 of 175 are mobile",
          "Checkpoint so a stop is resumable, and log what the stop dropped",
        ],
        connects: ["contact gap", "scrap facebook", "outreach"],
        depends: [],
      },
      {
        name: "outreach",
        effect:
          "Draft the first touch — email leads for the Gulf/Egypt majority (119 emails), WhatsApp for the Sudan slice (45 mobiles)",
        order: [f("lead"), s("/scrape")],
        steps: [
          "Arabic written first, English mirrored; personalization read from Twenty",
          "Email through Resend on an outreach subdomain; WhatsApp through hogwarts' Evolution API",
          "Never build a second sender — hogwarts already ships retry, rate limiter, templates, dispatch",
          "A human approves before anything reaches a school; stop the cadence on any reply",
        ],
        connects: ["leads", "scrap whatsapp", "prospect"],
        depends: [],
      },
      {
        name: "pipeline health",
        effect:
          "The CRM funnel's shape — stages, tiers, overdue next-actions. Not /health (engine config) and not /measure (published-social numbers)",
        order: [f("lead"), s("/scrape"), m("reference_crm")],
        steps: [
          "Read stage + tier + nextActionAt tallies over REST",
          "Surface anything overdue — the King Fahad conversion sat overdue since 2026-06-15 unnoticed",
          "Refresh .claude/memory/pipeline.json from this rather than hand-copying it",
        ],
        connects: ["contact gap", "leads", "captain"],
        depends: [],
      },
      {
        name: "scrap facebook",
        effect:
          "The Page About/Intro lane — 13 rows, the whole surface. Dedicated account, throttled, never Abdout's",
        order: [
          f("lead"),
          s("/scrape"),
          p("Chrome DevTools"),
          h("scrape-guard"),
        ],
        steps: [
          "Read the About/Intro tab, NOT the feed — the feed is why the earlier yield was near zero",
          "Split Pages from Groups; a /groups/ URL is not a school lead",
          "FB_SCRAPE_PROFILE + FB_SCRAPE_PORT + FB_SCRAPE_DELAY_MS, or scrape-guard blocks the run",
          "Publishing moved to a System User (2026-08-19) so a scrape ban no longer touches it — keep the scrape account at ZERO roles so losing it stays cheap",
        ],
        connects: ["enrich", "scrap", "scrap whatsapp"],
        depends: [],
      },
      {
        name: "scrap whatsapp",
        effect:
          "Not a thing — WhatsApp has no scrapeable surface. Routes to what is real: harvest numbers from the public web and FB About tabs, then SEND through the Evolution API",
        order: [f("lead"), s("/scrape")],
        steps: [
          "Say the honest part first: there is no WhatsApp directory to crawl",
          "Harvest: the FB About and website lanes, then normalize-contacts.ts to E.164",
          "Label mobile vs landline — a landline in a WhatsApp campaign is a silent non-delivery",
          "Send: hogwarts/src/lib/whatsapp/ — dedicated number, separate instance, warm-up ramp, stop-on-reply",
        ],
        connects: ["outreach", "scrap facebook", "enrich"],
        depends: [],
      },
      {
        name: "scrap for hogwarts",
        effect:
          "Product-scoped — the school lane, the 3,156-lead workspace. Also `scrap facebook for hogwarts`",
        order: [f("lead"), s("/scrape")],
        steps: [
          "Resolve scope from .claude/memory/repositories.json",
          "Keychain account = hogwarts; code in hogwarts/scripts/crm/",
          "The lead object is the school (Company with stage/tier/leadStatus custom fields)",
        ],
        connects: ["scrap", "leads"],
        depends: [],
      },
      {
        name: "scrap for mkan",
        effect:
          "Product-scoped — the rental lane, where the lead is a property host, not a school",
        order: [f("lead"), s("/scrape")],
        steps: [
          "Keychain account = mkan; code in mkan/scripts/crm/ — 52 files, the canonical implementation",
          "Growth must come from hosts NOT on Airbnb: Sudan has ~120 listings across 67 hosts nationally",
          "Same conclusion as hogwarts: coverage is not the constraint, inventory is",
        ],
        connects: ["scrap", "leads"],
        depends: [],
      },
      {
        name: "scrap tiktok",
        effect:
          "Kigali rentals posted as TikTok videos → mkan CRM homes at VETTING (scrape §4b)",
        order: [f("lead"), s("/scrape")],
        steps: [
          "Code: mkan/scripts/crm/tiktok.ts — `pnpm crm:tiktok` (discover → fetch → read → upsert), dry run unless --apply",
          "No login: yt-dlp on public videos of seed accounts + 3 rotating web-search phrases a day; search PROPOSES accounts, a human promotes (`crm:tiktok-seeds`)",
          "Each video → Twenty home at VETTING (source TIKTOK, frames on S3) + its poster as host; never publishes",
          "Daily Hermes cron mkan-tiktok-sweep 06:00 (fetch 40 / read 80); /tiktok runs it now; status: `pnpm crm:tiktok-status`",
        ],
        connects: ["scrap for mkan", "scrap"],
        depends: [],
      },
      {
        name: "scrap facebook for mkan",
        effect:
          "Kigali rental posts in Facebook groups → the TikTok pipeline → mkan CRM homes at VETTING (scrape §4c)",
        order: [f("lead"), s("/scrape")],
        steps: [
          "Code: mkan/scripts/crm/facebook-rentals.ts — `pnpm crm:fb-rentals` (capture → read → upsert), dry run unless --apply",
          "Dedicated scrape account only (FB_SCRAPE_PORT/PROFILE, chrome-scrape.sh); seeds are human-curated groups, the bot never searches or joins",
          "Same reader, gates and dupKey as TikTok: a home already on the board gets a note, not a copy",
          "Marketplace is closed to the scrape account (2026-10-21); no schedule until seeds exist",
        ],
        connects: ["scrap for mkan", "scrap tiktok", "scrap facebook"],
        depends: [],
      },
      {
        name: "tiktok homes",
        effect:
          "Same lane, said as the inventory: TikTok rental videos in Kigali → mkan CRM",
        order: [f("lead"), s("/scrape")],
        steps: [
          "Code: mkan/scripts/crm/tiktok.ts — `pnpm crm:tiktok` (discover → fetch → read → upsert), dry run unless --apply",
          "No login: yt-dlp on public videos of seed accounts + 3 rotating web-search phrases a day; search PROPOSES accounts, a human promotes (`crm:tiktok-seeds`)",
          "Each video → Twenty home at VETTING (source TIKTOK, frames on S3) + its poster as host; never publishes",
          "Daily Hermes cron mkan-tiktok-sweep 06:00 (fetch 40 / read 80); /tiktok runs it now; status: `pnpm crm:tiktok-status`",
        ],
        connects: ["scrap for mkan", "scrap"],
        depends: [],
      },
      {
        name: "اسحب",
        effect: "Arabic for `scrap` — the same umbrella, measured first",
        order: [f("lead"), s("/scrape")],
        steps: ["Identical to `scrap` — see its steps"],
        connects: ["scrap"],
        depends: [],
      },
      {
        name: "جمع بيانات",
        effect:
          "Arabic for data collection — routes to enrichment, since the gap is contacts and not names",
        order: [f("lead"), s("/scrape")],
        steps: ["Identical to `enrich` — see its steps"],
        connects: ["enrich", "scrap"],
        depends: [],
      },
      {
        name: "عملاء محتملين",
        effect:
          "Arabic for leads — the 130 contactable tier-A/B schools waiting to be worked",
        order: [f("lead"), s("/scrape")],
        steps: ["Identical to `leads` — see its steps"],
        connects: ["leads", "outreach"],
        depends: [],
      },
      {
        name: "seek",
        effect:
          "The open opportunity loop — discover openings, tailor the CV and letter, apply, follow up, and brief on replies — run by anyone in their own Claude Code from their own profile; jobs live, scholarships, admission, visa and funding next",
        order: [s("/seek")],
        steps: [
          "Setup: copy scripts/seek/profile.example.json to seek/profile.json and fill identity, sweep brief and strategy with the person",
          "pnpm seek:facts — the CVs become the only claims a letter may make",
          "pnpm seek:google + seek:discover + seek:ingest — open chances into the inbox",
          "pnpm seek:wave + seek:send --apply — tailored, gated, capped applications",
          "pnpm seek:loop --install — the whole loop every 30 min; replies brief the person",
        ],
        connects: ["jobs", "apply"],
        depends: [],
      },
      {
        name: "jobs",
        effect:
          "Abdout's own instance of seek — his and Databayt's income lane: jobs, gigs, tenders, client requests and funding programs across Rwanda, Kenya, Nigeria, the Gulf and Sudan, run by the self-sending loop and tracked on sales.databayt.org",
        order: [s("/jobs")],
        steps: [
          "pnpm jobs:loop --status + pnpm jobs:digest — report applications sent this week first",
          "Clear HOLD: supply what holdReason names, move the card to Approved",
          "pnpm jobs:discover + in-session Indeed/AI-training scans → jobs/inbox → pnpm jobs:ingest",
          "pnpm jobs:requests — databayt.org wizard requests become CLIENT_PROJECT cards",
          "pnpm jobs:funding --due 30 — then research + seed the Funding & Programs board",
        ],
        connects: ["seek", "apply", "وظائف", "scrape"],
        depends: [],
      },
      {
        name: "apply",
        effect:
          "Draft the next applications from the jobs board — Gmail drafts and portal packets, tailored from the real CV, never sent",
        order: [s("/jobs")],
        steps: ["Same lane as `jobs apply [n]` — see the jobs spell"],
        connects: ["jobs"],
        depends: ["jobs"],
      },
      {
        name: "وظائف",
        effect:
          "The Arabic call for the jobs lane — وظائف، فرص، مناقصات all route to /jobs",
        order: [s("/jobs")],
        steps: ["Identical to `jobs` — see its steps"],
        connects: ["jobs"],
        depends: [],
      },
    ],
  },
  {
    id: "floo-network",
    number: "21",
    name: "The Floo Network",
    subtitle: "Conversation to conversion",
    description:
      "The Floo Network is the one magical transport where you must say the destination clearly or you arrive somewhere random — which is the entire thesis of this school. The CRM holds 3,156 school leads and has converted none of them, so every number here starts at zero on purpose: 0 funnel sessions, 0 gates instrumented, 0 active paying schools against a Q3 2026 target of 1. Since 2026-08-22 the lane is instrumented: the gates census measured 377 reachable unmessaged schools (222 verified-mobile, 155 email), the chatbot captures typed identifiers (rate-limited, saasMarketing mode only), the outreach workflow is ACTIVE with its cards in private #hogwarts-funnel, and the roll scripts (hogwarts scripts/funnel/) drain a ramped queue. Conversions are still zero. So the work is not building machinery — it is sending, qualifying on the seven questions a sale requires, giving value before asking for money, and never letting a lead go quiet without a smart next touch. The funnel logic is deterministic and costs zero tokens per lead; the LLM only ever drafts follow-up copy in batches on the Max pool. Code lives in hogwarts/ and mkan/; kun holds the routing and none of the funnel.",
    quote:
      '"follow up" — and the lead that went quiet three weeks ago gets a guide it has never seen, not a "just checking in". Every touch carries something new, or it does not fire at all.',
    spells: [
      {
        name: "funnel",
        effect:
          "The umbrella — with no argument it reports where every lead is stuck and names the biggest stall",
        order: [f("funnel"), s("/funnel"), m("project_lead_engine")],
        steps: [
          "No argument: count every gate and name the gate holding the most stalled leads",
          "The ladder is the UNION of existing enums — never invent a stage name",
          "COLD belongs to /scrape; this lane starts at REPLIED",
          "hogwarts Postgres is the source of truth; Twenty is a mirrored Kanban",
        ],
        connects: ["qualify", "segment", "nurture", "follow up"],
        depends: [],
      },
      {
        name: "qualify",
        effect:
          "The seven facts a sale actually requires, asked one turn at a time — nothing else is asked",
        order: [f("funnel"), s("/funnel")],
        steps: [
          "Authority, student count, country, curriculum, current system, term start, a reachable channel",
          "One question per gate; a gate missing its question, field, asset or timer is broken",
          "You cannot issue an invoice without all seven — that is why each one is asked",
          "The LLM never advances a gate; only a deterministic parse does",
        ],
        connects: ["funnel", "segment"],
        depends: [],
      },
      {
        name: "segment",
        effect:
          "The customer department — a pure function of collected facts that routes owner, cadence, asset and price",
        order: [f("funnel"), s("/funnel")],
        steps: [
          "hogwarts: <authority>-<band>-<rail>-<term>. mkan: <units>-<airbnb>-<wave>-<photos>",
          "Bands come from pricing/config.ts: 100 = free ceiling, 20 = $30 floor, 1000 = enterprise",
          "Rail sets the channel — sd is WhatsApp-first, gulf/eg is EMAIL-first (119 emails vs 45 mobiles)",
          "Never a stored gate: recompute on read so it cannot go stale against its own inputs",
        ],
        connects: ["funnel", "qualify", "nurture"],
        depends: [],
      },
      {
        name: "nurture",
        effect:
          "Give before asking — the value ladder, and the gate/segment pairs that have no gift attached",
        order: [f("funnel"), s("/funnel"), s("/carousel")],
        steps: [
          "Every touch carries a NEW asset; no unsent asset means the touch does not fire",
          "Assets are made by /carousel, /draft and /higgs and referenced BY URL, never generated at runtime",
          "The strongest gives are already built: hogwarts’ sandbox in the school’s own name, mkan’s pre-built listing plus a claim token",
          "Report every pair with no asset — that is a question asked with no gift",
        ],
        connects: ["funnel", "segment", "follow up"],
        depends: [],
      },
      {
        name: "follow up",
        effect:
          "The stall sweep and the smart next touch — the step that decides whether any of the rest worked",
        order: [
          f("funnel"),
          s("/funnel"),
          h("funnel-guard"),
          h("funnel-yield"),
        ],
        steps: [
          "The clock is launchd + Vercel cron, never a Twenty CRON — Twenty is down whenever the Mac sleeps",
          "Touches 1-2 are templated and send unattended; touches 3+ are drafted and need a recorded human yes",
          "Drafting is ONE claude -p session per tick on the Max pool — never one call per lead",
          "Stop on reply instantly: freeze the cadence, advance the gate if it parses, hand to a human",
          "Four touches then DORMANT; at +90d re-enter at the gate it stalled at with an unseen asset",
        ],
        connects: ["funnel", "stalled", "nurture"],
        depends: [],
      },
      {
        name: "stalled",
        effect:
          "Who went quiet, at which gate, for how long — read-only, and the DORMANT sweep",
        order: [f("funnel"), s("/funnel")],
        steps: [
          "Report per gate: how many are past the stall timer and the median days silent",
          "DORMANT is Lead.status=ARCHIVED plus nextFollowUpAt +90d and a dormant:<gate> tag",
          "Nothing is ever deleted — a deleted row is an outreach history nobody can audit",
          "This mode never sends; sending is follow up, and it is opt-in",
        ],
        connects: ["funnel", "follow up"],
        depends: [],
      },
      {
        name: "chatbot",
        effect:
          "The capture surface — the site widget and WhatsApp writing to ONE record through one server action",
        order: [f("funnel"), s("/funnel")],
        steps: [
          "hogwarts already has it and it persists nothing; the work is capture, not construction",
          "Join key is a session cookie until an identifier lands, then inbound:<email> or inbound:wa:<e164>",
          "Capture runs PARALLEL to the LLM call — a capture failure must never block a reply",
          "Check EN/AR dictionary parity and that Arabic-Indic digits normalize, or every Sudanese number is dropped",
        ],
        connects: ["funnel", "qualify"],
        depends: [],
      },
      {
        name: "قمع",
        effect: "Arabic for `funnel` — same lane, which is how Abdout says it",
        order: [f("funnel"), s("/funnel")],
        steps: ["Identical to `funnel` — see its steps"],
        connects: ["funnel"],
        depends: [],
      },
      {
        name: "تأهيل",
        effect: "Arabic for `qualify`",
        order: [f("funnel"), s("/funnel")],
        steps: ["Identical to `qualify` — see its steps"],
        connects: ["qualify"],
        depends: [],
      },
      {
        name: "متابعة",
        effect: "Arabic for `follow up`",
        order: [f("funnel"), s("/funnel")],
        steps: ["Identical to `follow up` — see its steps"],
        connects: ["follow up"],
        depends: [],
      },
    ],
  },
  {
    id: "departments",
    number: "22",
    name: "The Departments",
    subtitle: "One word per department",
    description:
      "Each department is one word — the keyword, the slash command, the lead agent and the spell. Say the word with a repository and a request, and the door shows the board or fills the right formula and hands it to the lead.",
    quote:
      '"video hogwarts intro film" — the same ticket as Video, Hogwarts, Intro film in the app.',
    spells: [
      {
        name: "video",
        effect:
          "Films from a one-line brief to an approved master — plan, script, shoot, edit, review",
        order: [f("video"), s("/video")],
        steps: [
          "Open the video door: the board, or match your request to a formula",
          "Hand the filled prompt to the video lead on its route",
          "Stop at every human gate; never approve for the person",
        ],
        connects: ["produce", "edit"],
        depends: [],
      },
      {
        name: "image",
        effect:
          "Stills and image packs — real captures, generated heroes, carousels, checked before they go out",
        order: [f("image"), s("/image")],
        steps: [
          "Open the image door: the board, or match your request to a formula",
          "Hand the filled prompt to the image lead on its route",
          "Run media-qa before anything is published",
        ],
        connects: ["shoot", "higgs"],
        depends: [],
      },
      {
        name: "marketing",
        effect:
          "Brand content — calendar, drafts, approval, publishing and the numbers back",
        order: [f("marketing"), s("/marketing")],
        steps: [
          "Open the marketing door: the board, or match your request to a formula",
          "Hand the filled prompt to the marketing lead on its route",
          "Stop at the human approval gate before anything is published",
        ],
        connects: ["social", "draft"],
        depends: [],
      },
      {
        name: "sales",
        effect:
          "Leads to paying schools — outreach, funnel, proposals and pricing",
        order: [f("sales"), s("/sales")],
        steps: [
          "Open the sales door: the board, or match your request to a formula",
          "Hand the filled prompt to the sales lead on its route",
          "Keep money and customer names off public issues",
        ],
        connects: ["funnel", "scrape"],
        depends: [],
      },
      {
        name: "business",
        effect:
          "The company level — what to do next, the weekly cadence, decisions and the canon",
        order: [f("business"), s("/business")],
        steps: [
          "Open the business door: the board, or match your request to a formula",
          "Hand the filled prompt to the business lead on its route",
          "Weigh the options against the drive — cash flow first",
        ],
        connects: ["captain", "weekly"],
        depends: [],
      },
      {
        name: "support",
        effect:
          "Customers and reports — triage, incidents, domains and monitoring",
        order: [f("support"), s("/support")],
        steps: [
          "Open the support door: the board, or match your request to a formula",
          "Hand the filled prompt to the support lead on its route",
          "Close the loop with the person who reported",
        ],
        connects: ["report", "incident"],
        depends: [],
      },
      {
        name: "tech",
        effect: "Engineering — build, check, ship, watch and QA the products",
        order: [f("tech"), s("/tech")],
        steps: [
          "Open the tech door: the board, or match your request to a formula",
          "Hand the filled prompt to the tech lead on its route",
          "Verify with the check gate before anything ships",
        ],
        connects: ["check", "ship"],
        depends: [],
      },
      {
        name: "rnd",
        effect:
          "Research and development — sync, bench, learn and the textbook twins",
        order: [f("rnd"), s("/rnd")],
        steps: [
          "Open the rnd door: the board, or match your request to a formula",
          "Hand the filled prompt to the rnd lead on its route",
          "Keep evidence with the finding",
        ],
        connects: ["sync", "learn"],
        depends: [],
      },
      {
        name: "ceo",
        effect:
          "The calls across departments — where the week goes, a yes or no, the scorecard, an order split",
        order: [f("ceo"), s("/ceo")],
        steps: [
          'Address it by name: "ceo, where should the week go"',
          "Open the ceo door: the board, or match your request to a formula",
          "It reads and decides; the departments build",
        ],
        connects: ["captain", "weekly", "canon", "decide"],
        depends: [],
      },
    ],
  },
];

// ─── Workflows ──────────────────────────────────────────────────────────────────

export const workflows: Workflow[] = [
  {
    id: "feature-pipeline",
    name: "Feature Pipeline",
    description: "The full pipeline — idea to customer's hands",
    steps: [
      {
        keyword: "idea",
        action: "Structured GitHub issue with acceptance criteria",
      },
      { keyword: "spec", action: "Data model + file plan + human approval" },
      { keyword: "plan", action: "Architecture decisions + tradeoffs" },
      { keyword: "tasks", action: "Dependency-ordered work list" },
      {
        keyword: "schema",
        action: "Prisma model + migration + Zod validation",
      },
      {
        keyword: "code",
        action: "Server actions with auth + tenant isolation",
      },
      { keyword: "wire", action: "Pages + forms + tables + i18n" },
      { keyword: "check", action: "Type-check + build + visual verify" },
      { keyword: "ship", action: "Commit + deploy to production" },
      { keyword: "watch", action: "Health check + close issue" },
    ],
  },
  {
    id: "morning-start",
    name: "Morning Start",
    description: "Begin your day",
    steps: [
      { keyword: "dev", action: "Server rises, Chrome opens" },
      { keyword: "code", action: "Write your changes" },
      { keyword: "build", action: "Verify everything compiles" },
    ],
  },
  {
    id: "quick-fix",
    name: "Quick Fix",
    description: "Patch and ship fast",
    steps: [
      { keyword: "fix", action: "Auto-repair errors" },
      { keyword: "build", action: "Verify clean" },
      { keyword: "quick", action: "Fast commit + push" },
    ],
  },
  {
    id: "report-fix",
    name: "Report to Fix",
    description: "User reports issue → auto-fix → close",
    steps: [
      { keyword: "report", action: "Find open report issues" },
      { keyword: "see", action: "Screenshot the reported page" },
      { keyword: "debug", action: "Console errors, network failures" },
      { keyword: "fix", action: "Edit minimum code needed" },
      { keyword: "build", action: "Verify no regressions" },
      { keyword: "push", action: "Commit + push to main" },
    ],
  },
  {
    id: "design-to-code",
    name: "Design to Code",
    description: "Figma to production",
    steps: [
      { keyword: "figma", action: "Get design context" },
      { keyword: "component", action: "Create React component" },
      { keyword: "atom", action: "Compose primitives" },
      { keyword: "template", action: "Assemble layout" },
      { keyword: "block", action: "Add business logic" },
    ],
  },
  {
    id: "quality-gate",
    name: "Quality Gate",
    description: "Full audit before release",
    steps: [
      { keyword: "test", action: "Run all tests" },
      { keyword: "security", action: "OWASP Top 10" },
      { keyword: "performance", action: "Core Web Vitals" },
      { keyword: "check", action: "Build + visual verify" },
    ],
  },
  {
    id: "clone-adapt",
    name: "Clone and Adapt",
    description: "Reuse existing work",
    steps: [
      { keyword: "clone", action: "Fetch from source" },
      { keyword: "extend", action: "Adapt to project" },
      { keyword: "build", action: "Verify integration" },
      { keyword: "test", action: "Confirm behavior" },
    ],
  },
  {
    id: "release-chain",
    name: "Release",
    description: "One spell — verified, shipped, watched, recorded",
    steps: [
      { keyword: "handover", action: "Niche-keyword QA on the block" },
      { keyword: "check", action: "Typecheck + build + visual" },
      { keyword: "ship", action: "Vercel --prod with auto-fix" },
      { keyword: "watch", action: "Production smoke test" },
    ],
  },
  {
    id: "media-studio",
    name: "Media Studio",
    description: "An asset from need to the showroom — the right lane by type",
    steps: [
      {
        keyword: "calendar",
        action: "Which brand, which slot, which ad pillar the asset serves",
      },
      {
        keyword: "showroom",
        action: "Library lookup first — do we already own the shot? (free)",
      },
      {
        keyword: "higgs",
        action:
          "Text-free photography: model/ratio/style from the tables, batch, register --type",
      },
      {
        keyword: "carousel",
        action:
          "Text-bearing formats: 1-slide card or full deck — Thmanyah type, brand frame",
      },
      {
        keyword: "approve",
        action: "Human gate — copy and media staged together",
      },
      {
        keyword: "publish",
        action: "Approved media rides the post to its channels",
      },
      {
        keyword: "measure",
        action: "Reach and attribution read back per post",
      },
    ],
  },
  {
    id: "film-line",
    name: "Film Line",
    description:
      "A film from one-line brief to the channels — the production ledger, then the right tool per stage",
    steps: [
      {
        keyword: "produce",
        action:
          "Open the project: brand, category, subject, and the 14-stage ledger",
      },
      {
        keyword: "draft",
        action:
          "Arabic script first, English mirrored; script sign-off before anything heavy",
      },
      {
        keyword: "shoot",
        action: "Still frames of the real product pages the film claims",
      },
      {
        keyword: "record",
        action:
          "Screen-record the real flows, with fake devices and no real camera",
      },
      {
        keyword: "blender",
        action: "3D scenes and flythroughs, rendered headless",
      },
      {
        keyword: "higgs",
        action: "Generated scenes and stills, marked illustrative",
      },
      {
        keyword: "motion graphic",
        action: "HyperFrames titles, captions and overlays from code",
      },
      {
        keyword: "edit",
        action: "Cut footage, voice and music into one timeline, then render",
      },
      {
        keyword: "approve",
        action: "Human gates: look, then the exact version",
      },
      {
        keyword: "publish",
        action: "Separate publish approval, then the channels",
      },
    ],
  },
  {
    id: "lead-acquisition",
    name: "Lead Acquisition",
    description:
      "Measure the gap, then work the highest-yield lane — discovery last, never first",
    steps: [
      {
        keyword: "contact gap",
        action: "Measure — 175 contactable, 2,941 map-pin-only",
      },
      {
        keyword: "leads",
        action: "The 130 contactable tier-A/B schools, unworked",
      },
      { keyword: "enrich", action: "FB About + website — ceiling +40 rows" },
      {
        keyword: "outreach",
        action: "Email first, WhatsApp for the Sudan slice",
      },
      {
        keyword: "pipeline health",
        action: "Stages, tiers, overdue next-actions",
      },
    ],
  },
  {
    id: "conversion-funnel",
    name: "Conversion Funnel",
    description:
      "A replied lead to a paying customer — count the gates, segment on what was collected, prove every gate has a gift, sweep the stalls, then drain the queue only if someone asked out loud.",
    steps: [
      {
        keyword: "funnel",
        action:
          "Count every gate and name the one holding the most stalled leads",
      },
      {
        keyword: "qualify",
        action:
          "Check the seven facts a sale requires are the questions actually asked",
      },
      {
        keyword: "segment",
        action:
          "Recompute the key; it routes owner, cadence, asset and price path",
      },
      {
        keyword: "nurture",
        action:
          "Find gate/segment pairs with no asset — a question asked with no gift",
      },
      {
        keyword: "stalled",
        action: "Who went quiet, where, for how long; run the DORMANT sweep",
      },
      {
        keyword: "follow up",
        action: "Draft on the Max pool, gate on a human yes, then dispatch",
      },
    ],
  },
  {
    id: "textbook-pipeline",
    name: "Textbook Pipeline",
    description:
      "A scanned textbook to a verified Markdown twin — transcribed, blind-checked, adjudicated, benchmarked",
    steps: [
      {
        keyword: "textbook",
        action: "Render pages/<N>.webp beside textbook.pdf",
      },
      {
        keyword: "contract",
        action: "Template the book's contract from structure.json",
      },
      {
        keyword: "transcribe",
        action: "One reader per 8 pages, one file per page",
      },
      {
        keyword: "agreement",
        action: "Blind second read of a random + risk sample, six axes",
      },
      {
        keyword: "adjudicate",
        action:
          "Every disagreement settled against the scan; the contract learns",
      },
      {
        keyword: "textbook bench",
        action: "Score the pipeline on the corpus; persist the trend",
      },
    ],
  },
  {
    id: "textbook-loop",
    name: "Textbook Loop",
    description:
      "Nightly: the next unverified textbook to a published, verified Markdown twin at its predictable URL",
    steps: [
      {
        keyword: "textbook status",
        action: "Sense both URLs and the twin gate per subject",
      },
      {
        keyword: "textbook loop",
        action: "Pick, stage and run a capped, resumable transcription",
      },
      {
        keyword: "agreement",
        action: "A complete book: blind 24-page re-read by a second model",
      },
      {
        keyword: "adjudicate",
        action: "Settle every disagreement against the scan",
      },
      { keyword: "land the twin", action: "Publish when the twin gate passes" },
      {
        keyword: "contract",
        action: "Sundays: observed cases become cross-book presets",
      },
    ],
  },
  {
    id: "pwa",
    name: "PWA Lane",
    description:
      "A product a phone can install — audited, built per tenant, pushed through the deploy lane, verified on the live hosts",
    steps: [
      {
        keyword: "pwa",
        action:
          "audit <url> — install criteria, every icon, the precache list, theme-color",
      },
      {
        keyword: "pwa",
        action:
          "build — icons, per-tenant manifest, service worker, offline page, outbox kind",
      },
      {
        keyword: "pwa",
        action:
          "push — PushSubscription, VAPID, web-push processor on the push cron, preferences toggle",
      },
      { keyword: "check", action: "tsc + build + i18n validate" },
      {
        keyword: "deploy",
        action:
          "Cloudflare cycle: restore point, DDL, secrets, smoke, real-login verify",
      },
      {
        keyword: "watch",
        action:
          "Audit both tenants live; offline page renders; push round-trip",
      },
    ],
  },
];

// ─── Helpers ────────────────────────────────────────────────────────────────────

export const orderTypeLabels: Record<OrderType, string> = {
  familiar: "Agent",
  portal: "MCP",
  skill: "Skill",
  hook: "Hook",
  ward: "Ward",
  memory: "Memory",
};
