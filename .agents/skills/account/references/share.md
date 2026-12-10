# Share — company accounts go by role, never by password

A company or brand account has one owner (the org owner's machine). Everyone else gets in by the
platform's own access model:

| Platform                 | How a teammate gets access                                                                                                                    |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| GitHub                   | org invite: `gh api -X PUT /orgs/<org>/memberships/<login> -f role=member`                                                                    |
| Neon                     | project/org member (needs the Neon console; no repo helper)                                                                                   |
| Meta Business            | a role in the portfolio (content/insights only unless more is needed); the invite wizard carries one asset at a time, check the Review screen |
| CRM (Twenty)             | a workspace seat in the admin UI (the REST API cannot invite)                                                                                 |
| Slack                    | workspace invite from the signed-in admin                                                                                                     |
| Google                   | a group or shared drive, never a shared login                                                                                                 |
| Cloudflare, Hetzner, AWS | a member/IAM user with the narrowest role                                                                                                     |
| A secret one repo needs  | the repo's own secret lane (Keychain `cf-<repo>-<VAR>` + that repo's secrets script), never chat                                              |

Rules:

- **Never share a password, a token or a session.** If a person needs a key, they get their own
  seat and mint their own key.
- Never put a company login in a teammate's browser. Revoke by removing the role.
- Departments share through their `dept@` alias being a member, not a person's inbox.

## The request queue

Teammates ask from the Machine app; a lead approves; the engine Mac runs it. That runner is the
`onboard-errand` skill (`.claude/skills/onboard-errand/`). It does `github.invite` and
`gist.share` itself and fails the types with no safe API (`crm.user`, `neon.member`) with a note a
person can act on. Types that need the signed-in browser (`slack.invite`, `mailbox`) stay
`approved` and print `run account: ...`: run this skill with that line (the alias flow is
`email.md`), then close the request. Never guess an endpoint.

Record each share in the ledger row's `usedBy`/`notes`; the recipe's `share.steps` list the exact
clicks.
