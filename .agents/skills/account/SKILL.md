---
name: account
description: One door for accounts, keys and pages — sign up, log in, connect, share, renew
when_to_use: "Use when an account, login, API key or page is the task: create or sign up for an account, log into a service, a CLI or site not authenticated, get the API key, connect a service, create a brand page, an official email, or a site errand done in the entity's name. Triggers on: account, accounts, sign up for, create an account, log into X, sign me in, not authenticated, session expired, on my behalf, like cowork, get the API key, connect <service>, create a page, official email, نيابة عني, حساب, أنشئ حساب, سجل دخول."
argument-hint: "<service id or what to get done, e.g. 'cloudflare token' | 'mtn-momo keys for food'>"
lane: build
effort: medium
---

# account — the one door

Replaces `auth`, `behalf` and `credentials`. Recipes (how to do each service) are public JSON in
`.claude/accounts/services/<id>.json`. The ledger `~/.claude/accounts.json` and the entity profile
`~/.claude/state/entity.json` are private. Secrets live only in the Keychain (`keychain` skill).

Script: `node ~/kun/.claude/skills/account/scripts/account.mjs` (`init`, `status`, `plan`,
`record`, `verify`, `doctor`, `list`).

## 0. Whose name? (read `references/identity.md` once)

Abdout's own Mac, databayt entity: free accounts, don't ask first. Anyone else's Mac: only that
person's own identity. Company and brand accounts: only the org owner's Mac, then shared by role.
Never another person's identity. Never a second account to dodge a limit.

## 1. Decide

1. Is the service in the ledger? (`account.mjs status`) -> **login**: `references/login.md`.
2. Not in the ledger -> **signup**: `references/signup.md`. Email first: `references/email.md`.
3. Needs a key, token or CLI -> **connect**: `references/connect.md`.
4. A teammate needs access -> **share**: `references/share.md` (by role, never a password).
5. A brand page or social account -> `references/social.md`; wiring publishing is the `facebook` skill.
6. Domain or mailbox health -> the `domains` skill. A whole machine -> `provision`.

## 2. The loop (always the same)

```
node ~/kun/.claude/skills/account/scripts/account.mjs plan <id> [--for person|org|brand:<x>]
node ~/kun/.claude/skills/account/scripts/account.mjs email plan [--members a,b] [--departments x,y]   # which aliases, on which mailbox, offline
```

1. Read the plan. It is a numbered checklist; gates are marked `[YOU]` or `[OWNER]`.
2. Do each step in order, one at a time. Use the vault Chrome (`new_page` with `background: true`).
3. **Stop at every `[YOU]` / `[OWNER]` gate.** Say what is waiting and where. Do not work around it.
4. Store each secret from stdin: `printf %s "$V" | node ~/kun/.claude/scripts/keychain.mjs set NAME`.
5. `account.mjs record <id> --owner <o> --keychain a,b --used-by x --notes ".."` (no secrets in it).
6. `account.mjs verify <id>` and show the result. Not verified = not done.

No recipe for the service? Follow `references/signup.md` by hand, then write
`.claude/accounts/services/<id>.json` (public, scrubbed: no phone, address, personal email, id,
token; use `{org.domain}`-style placeholders; shape in the existing recipes and `schema.json`).

## 3. The gates (never route around)

| Gate                                                  | You do                                                                        |
| ----------------------------------------------------- | ----------------------------------------------------------------------------- |
| CAPTCHA / "are you human"                             | never solve it; fill the rest, then he ticks it **and clicks submit himself** |
| SMS / authenticator code                              | ask for the code                                                              |
| Payment, card, paid plan or converting trial          | stop; free tiers only unless he names the plan                                |
| KYC, ID upload, signing a contract                    | stop; prepare everything else                                                 |
| Anything public in his name                           | route through `/approve`                                                      |
| Terms forbid automation, or clear anti-bot            | stop and hand him the open page                                               |
| Owner approval (org/brand account on a non-owner Mac) | stop; ask the org owner                                                       |

Away from the Mac (`~/.claude/.present` absent): one `PushNotification` naming what waits.

## 4. Hard rules

- Secrets only in the Keychain, passed as bound args or stdin. Never in chat, a log, argv, the
  ledger, a commit or a screenshot. Report at most the first 4 characters.
- Prefer an existing session (vault, greenlist) over a password login. Never re-login a site the
  vault holds.
- An API beats the browser: use it when one token unlocks it.
- Central `.env` only; never `.env.local`.
- Tick only the terms boxes the sign-up requires; leave marketing boxes unticked.
- Max two retries per step, then report what the page says.
- Report in three lines: what exists now, where the secrets live, what proved it works. List any
  gate still waiting.

Heavy or multi-service work: hand to the `account` agent.
