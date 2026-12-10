---
name: onboard-errand
description: The engine Mac's errand runner — does the onboarding requests a lead approved (GitHub org invite, CRM seat, Neon member, alias, Slack, gist)
when_to_use: "Use on the engine Mac to run what teammates asked of Abdout from the Machine app and a lead approved: poll the approved requests, do the ones that are safe to automate, hand the browser ones to /account, report done or failed. Triggers on: onboard errand, run the requests, approved requests, requests to Abdout, invite a teammate, github invite, crm seat for a teammate, طلبات الانضمام."
argument-hint: "[--dry-run] [--login <login>] [--api <url>]"
lane: mechanical
model: haiku
context: fork
effort: low
---

# Onboard errand — approve once, the Mac does it

Contract: `.claude/scripts/bootstrap/CONTRACT.md` section 7. A teammate's Machine app files a request; a lead approves it in Kun; this runner (engine rights, the Mac's machine token) does the errand and closes it.

```
node .claude/skills/onboard-errand/scripts/run.mjs [--dry-run]
```

Token: `KUN_MACHINE_TOKEN`, else the keychain (`org.databayt.kun.machine`, account `<login>/KUN_MACHINE_TOKEN`). `--dry-run` reads the queue and prints what it would do; it changes nothing and posts nothing.

| Type | What the runner does |
| --- | --- |
| `github.invite` | `gh api -X PUT /orgs/databayt/memberships/<github> -f role=member` — fully automatic, then `done` |
| `crm.user` | `failed` with "needs the CRM admin UI": Twenty's REST has no workspace-member invite (`scripts/lib/twenty-rest.mjs` covers records only) |
| `neon.member` | `failed` with "needs the Neon console": no repo helper adds members |
| `alias` (legacy `mailbox`) | an address on the org domain: stays `approved`, prints the `account.mjs plan namecheap-alias --for person` hand-off line — run it through `/account` on this Mac, then close the request |
| `slack.invite` | needs Abdout's signed-in browser: stays `approved`, prints `run account: ...` — run `/account` with that line, then close it |
| `gist.share` | a gist cannot take collaborators: `done` with the gist id in the note, readable only by the requesting login |

Never guess an endpoint. A type with no safe path ends `failed` with a note a person can act on.
