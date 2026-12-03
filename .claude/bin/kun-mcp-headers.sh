#!/usr/bin/env bash
# headersHelper for the `kun` MCP server (https://kun.databayt.org/api/mcp): prints the auth header as JSON.
# Claude Code runs it each time it connects, so the machine token never sits in a config file.
# Token: KUN_MACHINE_TOKEN, else the macOS keychain (service org.databayt.kun.machine, account <login>/KUN_MACHINE_TOKEN
# — the same item the Machine app stores). Login: KUN_LOGIN, else "login" in ~/.kun/machine/settings.json.
# No token (or no keychain) prints {} and exits 0: the server answers 401 and the session carries on without it.
set -u
tok="${KUN_MACHINE_TOKEN:-}"
if [ -z "$tok" ] && [ -x /usr/bin/security ]; then
  login="${KUN_LOGIN:-}"
  if [ -z "$login" ] && [ -f "$HOME/.kun/machine/settings.json" ]; then
    login=$(sed -n 's/.*"login"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$HOME/.kun/machine/settings.json" | head -1)
  fi
  for acct in "${login:+$login/KUN_MACHINE_TOKEN}" "_/KUN_MACHINE_TOKEN"; do
    [ -n "$acct" ] || continue
    tok=$(/usr/bin/security find-generic-password -s org.databayt.kun.machine -a "$acct" -w 2>/dev/null) && [ -n "$tok" ] && break
    tok=""
  done
fi
tok=$(printf '%s' "$tok" | tr -d -c 'A-Za-z0-9._~+/=-')
if [ -n "$tok" ]; then printf '{"Authorization":"Bearer %s"}\n' "$tok"; else printf '{}\n'; fi
