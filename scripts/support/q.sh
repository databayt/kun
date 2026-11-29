#!/bin/bash
# q.sh [-w] [-s <school>] -c "select …" — psql on the hogwarts PRODUCTION database for one school.
# READ-ONLY by default (default_transaction_read_only=on). Pass -w as the FIRST arg to allow writes —
# only after Abdout typed "apply", with a backup taken first.
# Reads prefer the read-only role ($SUPPORT_DATABASE_URL_RO / Keychain cf-hogwarts-DATABASE_URL_RO); -w needs the read-write URL ($SUPPORT_DATABASE_URL / cf-hogwarts-DATABASE_URL)
# and REFUSES when only the read-only one exists. Never a file, never printed.
# (Give the SQL as -c "<sql>" or -f file.) The school id is available in SQL as :'school' (e.g.  select * from teachers where "schoolId" = :'school').
HERE="$(cd "$(dirname "$0")" && pwd)"; . "$HERE/lib.sh"
WRITE=0; [ "${1:-}" = "-w" ] && { WRITE=1; shift; }
SCHOOL="$SUPPORT_SCHOOL"; [ "${1:-}" = "-s" ] && { SCHOOL="$2"; shift 2; }
[ -f "$HERE/schools/$SCHOOL.json" ] || { echo "unknown school: $SCHOOL" >&2; exit 2; }
SID="$(cfg "$SCHOOL" c.schoolId)"
if [ "$WRITE" = 1 ]; then U="$(db_url rw)" || exit 1; else U="$(db_url ro)" || exit 1; fi
if [ "$WRITE" = 1 ]; then export PGOPTIONS=""; else export PGOPTIONS="-c default_transaction_read_only=on"; fi
# psql does not interpolate :'school' under -c, so a leading -c "<sql>" is fed through stdin instead.
if [ "${1:-}" = "-c" ]; then SQL="$2"; shift 2; printf '%s\n' "$SQL" | exec psql "$U" -X -A -F'|' -v ON_ERROR_STOP=1 -v "school=$SID" "$@"; fi
exec psql "$U" -X -A -F'|' -v ON_ERROR_STOP=1 -v "school=$SID" "$@"
