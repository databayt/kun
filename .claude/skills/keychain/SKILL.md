---
name: keychain
description: API keys and secrets in the OS keychain — store, read, inject, list
when_to_use: "Use when an API key or secret must be stored, read, injected into a command or exported via the OS keychain (value on stdin, never printed), or when asking which keys exist. Getting the key from a site is /account. Triggers on: keychain, credentials, api key, store the key, which keys do we have, secret, مفتاح."
argument-hint: "[set|has|env|list|export|delete] [NAME] | [status|setup|login] (legacy)"
lane: build
effort: medium
---

# keychain — secrets live here and nowhere else

Replaces `credentials`. Getting a key from a website is the `account` skill; this skill only
stores, reads and injects it. Values are never printed, never in argv, never in a file.

## The helper

```bash
node ~/kun/.claude/scripts/keychain.mjs <command> [NAME] [--service X]
```

| Command                                            | What it does                                                                                     |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `set NAME`                                         | value read from **stdin** (`printf %s "$V" \| node ~/kun/.claude/scripts/keychain.mjs set NAME`) |
| `has NAME`                                         | exit 0 if present, 1 if not; prints nothing                                                      |
| `env NAME[,NAME] [--ref svc/acct=ENV] -- cmd args` | run `cmd` with the secrets injected as env vars; never printed                                   |
| `list`                                             | names only                                                                                       |
| `export [NAME...]`                                 | `export NAME='value'` lines for `eval`, stdout only                                              |
| `delete NAME`                                      | remove the entry                                                                                 |

Service resolution: `--service X`, else `entityKeychainService` / slug from
`~/.claude/state/entity.json`, else `kun` (always `entity.keychainService || entity.slug || "kun"`;
the account is the env var name and the ledger pointer is `<service>/<ENV>`). On Abdout's Mac that is `databayt`.
Backends: macOS `security` (via `-i`, so the secret never sits in argv or `ps`), Windows
Credential Manager (PowerShell CredRead/CredWrite, target `<service>/<NAME>`), Linux `secret-tool`.

## Naming rule

**service = the entity slug, account = the env-var name** (`databayt` / `MOMO_API_KEY`). A ledger
`keychain[]` entry is the pointer `<service>/<account>`.

Legacy names stay as they are and are only **pointers, never migrated**, because deploy scripts
read them: `databayt-primary` and `databayt-secondary` (the two web identities, see
`account/references/login.md`), `org.databayt.kun.machine` (the Machine app token, account
`<login>/KUN_MACHINE_TOKEN`), `cf-<repo>-<VAR>` (per-repo production secrets, e.g. `cf-food-<VAR>`
with `scripts/cf-secrets.sh`; `cf-kun-...` for the social tokens), `privateemail-imap` (org mailbox
IMAP), `hetzner-cloud-token`, `cloudflare-zones` (DNS token for the `domains` skill),
`mkan-ANTHROPIC_API_KEY`-style per-product keys.

## The legacy script: credentials.sh

`/Users/abdout/kun/.claude/scripts/credentials.sh` stays as a thin legacy wrapper over the same
store (service `databayt`). Run `bash ~/kun/.claude/scripts/credentials.sh $ARGUMENTS`; no
argument shows status.

- **status** — show which API keys (Neon, PostHog, Notion, Slack, Airtable, Ref, GitHub token, ...)
  and web passwords are configured
- **setup** — interactive setup of the missing MCP API keys, stored in the Keychain
- **login [service]** — open a web service in Safari; passwords autofill from Safari/iCloud
- **set NAME** (value on stdin) / **export** — store a key / print env exports for shell sourcing

Prefer `keychain.mjs`; use `credentials.sh` for `status`, `setup` and `login`.

## After storing a key

1. Load it into the shell: `eval "$(node ~/kun/.claude/scripts/keychain.mjs export)"`.
2. Restart Claude Code so new MCP connections pick up `${VAR}` (expands from the launch
   environment; see `account/references/connect.md`).
3. Record the pointer in the ledger: `account.mjs record <id> --keychain <service>/NAME`.
4. Deliver to the repo's central `.env` (never `.env.local`) or its production secrets lane.

## Never

Print a secret, or put one in argv, a log, a commit, the ledger or a screenshot (first 4 characters
at most). Env reads must `.trim()`: a trailing newline breaks tokens.
