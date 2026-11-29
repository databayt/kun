#!/bin/bash
# land-ladder.sh — apply the two support migrations to hogwarts PROD, then commit + push the
# Phase 2/3 code (ladder + tech desk). Run only in the production window (after 21:00 CAT, or Thu/Fri).
# Additive, idempotent DDL. The code must not ship before the columns exist.
set -euo pipefail
. "$(dirname "$0")/lib.sh"
U="$(db_url rw)"
H=~/hogwarts
PATCH="$(dirname "$0")/parked/hogwarts-ladder-techdesk.patch"
# The ladder + tech desk are parked out of hogwarts (it stays steady). Bring them back first.
if [ ! -f "$H/prisma/migrations/20261129130000_support_ladder/migration.sql" ]; then
  git -C "$H" apply --check "$PATCH" && git -C "$H" apply "$PATCH"
fi
psql "$U" -X -v ON_ERROR_STOP=1 -f "$H/prisma/migrations/20261129120000_support_entries/migration.sql"
psql "$U" -X -v ON_ERROR_STOP=1 -c "ALTER TYPE \"ChatbotMode\" ADD VALUE IF NOT EXISTS 'schoolTech';"
sed '/ALTER TYPE/d' "$H/prisma/migrations/20261129130000_support_ladder/migration.sql" | psql "$U" -X -v ON_ERROR_STOP=1 -1
psql "$U" -X -A -t -c "select count(*) from information_schema.columns where (table_name='schools' and column_name='supportContactUserId') or (table_name='chatbot_threads' and column_name in ('tier','assignedToId')) or table_name='support_entries' and column_name='id';"
echo "migrations applied (expect 4 above)"
