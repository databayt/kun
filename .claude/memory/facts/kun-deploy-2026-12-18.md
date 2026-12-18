---
name: kun-deploy-2026-12-18
description: kun.databayt.org redeployed 2026-12-18 — Worker version, main sha, and what was verified
type: project
---

**kun.databayt.org redeployed 2026-12-18** — Worker version `df8318ed-9dba-4660-b496-b22f242911c5`, main at `66c8f4e`, build dir `~/.cache/cf-build/kun`.

Verified: `/api/health` 200 with `checks.database.pass: true` and uptime reset to seconds (new container serving), `/en` and `/ar` 200, and "The Mac's disk" present in the deployed chunk `1696-605591a01802b4ec.js`.

No schema or seed steps owed: `prisma/schema*` and `prisma/seeds|scripts` unchanged since the last deploy (2026-12-14, version `94be67c8`). Env: `/tmp/kun-prod-1218.env` (Vercel production pull + `cf-kun-*` Keychain values appended).

Related: [[kun-neon-quota]]