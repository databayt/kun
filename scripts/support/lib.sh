#!/bin/bash
# lib.sh — shared helpers for the support tools. Source it; never run it.
# School config: schools/<school>.json (ids only — no secrets, no phone numbers, no message text).
SUPPORT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SUPPORT_SCHOOL="${SUPPORT_SCHOOL:-alabidae}"

# cfg <school> <js expression on c> — read one value from the school config
cfg() { node -e 'const c=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const v=eval(process.argv[2]);console.log(v===undefined?"":typeof v==="object"?JSON.stringify(v):v)' "$SUPPORT_DIR/schools/$1.json" "$2"; }

# db_url — SUPPORT_DATABASE_URL, else the macOS Keychain item cf-hogwarts-DATABASE_URL. Never printed.
db_url() {
  local u="${SUPPORT_DATABASE_URL:-}"
  [ -n "$u" ] || u="$(security find-generic-password -s cf-hogwarts-DATABASE_URL -w 2>/dev/null)"
  u="$(printf %s "$u" | tr -d '"\r\n')"
  [ -n "$u" ] || { echo "no database URL: set SUPPORT_DATABASE_URL or store Keychain item cf-hogwarts-DATABASE_URL" >&2; return 1; }
  printf %s "$u"
}
