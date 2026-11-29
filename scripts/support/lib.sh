#!/bin/bash
# lib.sh — shared helpers for the support tools. Source it; never run it.
# School config: schools/<school>.json (ids only — no secrets, no phone numbers, no message text).
SUPPORT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SUPPORT_SCHOOL="${SUPPORT_SCHOOL:-alabidae}"

# cfg <school> <js expression on c> — read one value from the school config
cfg() { node -e 'const c=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const v=eval(process.argv[2]);console.log(v===undefined?"":typeof v==="object"?JSON.stringify(v):v)' "$SUPPORT_DIR/schools/$1.json" "$2"; }

# db_url [ro|rw] — never printed. "ro" (default, reads) PREFERS SUPPORT_DATABASE_URL_RO / Keychain cf-hogwarts-DATABASE_URL_RO,
# then falls back to the read-write URL. "rw" (writes) takes SUPPORT_DATABASE_URL / Keychain cf-hogwarts-DATABASE_URL only and
# REFUSES — it never falls back — when the machine holds just the read-only URL.
_kc() { security find-generic-password -s "$1" -w 2>/dev/null || true; }
_clean() { printf %s "$1" | tr -d '"\r\n'; }
db_url() {
  local mode="${1:-ro}" ro rw
  ro="$(_clean "${SUPPORT_DATABASE_URL_RO:-}")"; [ -n "$ro" ] || ro="$(_clean "$(_kc cf-hogwarts-DATABASE_URL_RO)")"
  rw="$(_clean "${SUPPORT_DATABASE_URL:-}")"; [ -n "$rw" ] || rw="$(_clean "$(_kc cf-hogwarts-DATABASE_URL)")"
  if [ "$mode" = rw ]; then
    if [ -n "$rw" ]; then printf %s "$rw"; return 0; fi
    [ -z "$ro" ] || { echo "write refused: only a read-only database URL is available on this machine (Keychain cf-hogwarts-DATABASE_URL_RO). Writes need Abdout's read-write URL." >&2; return 1; }
  else
    if [ -n "$ro" ]; then printf %s "$ro"; return 0; fi
    [ -z "$rw" ] || { printf %s "$rw"; return 0; }
  fi
  echo "no database URL: set SUPPORT_DATABASE_URL_RO (reads) or SUPPORT_DATABASE_URL, or store Keychain item cf-hogwarts-DATABASE_URL_RO / cf-hogwarts-DATABASE_URL" >&2
  return 1
}
