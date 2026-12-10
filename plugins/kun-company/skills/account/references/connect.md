# Connect — CLI logins, keys and MCP servers

After an account exists, connect it so the agent can use it. Recipes carry `cli` and `mcp`
blocks; `account.mjs plan <id>` prints them. By hand:

## CLI login

Each CLI keeps its own token after one login. Probe first, log in only if the probe fails.

| Tool       | Login                                                           | Probe                         |
| ---------- | --------------------------------------------------------------- | ----------------------------- |
| `gh`       | `gh auth login` (keyring)                                       | `gh auth status`              |
| `vercel`   | `vercel login`                                                  | `vercel whoami`               |
| `neon`     | `neon auth` (`neonctl` is the old alias)                        | `neon me`                     |
| `wrangler` | `wrangler login`                                                | `wrangler whoami`             |
| `aws`      | `aws configure` / SSO                                           | `aws sts get-caller-identity` |
| `gcloud`   | `bash ~/.claude/bin/gcloud-mcp.sh auth-login` (URL + code flow) | `gcloud auth list`            |
| `stripe`   | `stripe login`, or `STRIPE_API_KEY` from Keychain               | `stripe config --list`        |

An API key instead of a login: store it (`keychain` skill), then inject it into the one command:
`node ~/kun/.claude/scripts/keychain.mjs env NAME -- cmd args`.

## MCP servers

- The live config is **`~/.claude.json`** (user scope, written by `claude mcp add`), plus a
  project-root `.mcp.json`, plus claude.ai connectors. **`~/.claude/mcp.json` is never read**;
  `.claude/mcp.json` in kun is a catalog that `setup.sh` registers from.
- Register: `claude mcp add-json "<name>" '<json>' -s user` (single-quote the JSON so a literal
  `${VAR}` survives). Without `-s user` it lands in the project block.
- `${VAR}` in a definition expands from **Claude Code's launch environment**, not from `.env`
  (nothing sources it). Either bake the value with `claude mcp add -e KEY=value` (mode-600 file)
  or start Claude Code from a shell that exported it
  (`eval "$(node ~/kun/.claude/scripts/keychain.mjs export)"`).
- Remote HTTP servers expose `mcp__<srv>__authenticate` (an OAuth URL; approving completes it in
  session) and `complete_authentication` (paste the callback URL). claude.ai connectors (Gmail,
  Calendar, Drive) are not tool-drivable: use `/mcp`.
- A config change needs a **session relaunch**. Remove unused servers, don't disable them.
- Browser MCP broken: `mcp-doctor`.

## Then

Record the account (`account.mjs record`), run `account.mjs verify <id>`, and note any key's
renewal date.
