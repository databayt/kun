#!/bin/bash
# The sales department's silent jobs — 0 tokens, ids only, never sends to a school.
#
#   loop.sh daily    07:00  hogwarts crm:funnel-today → ~/.claude/state/sales/today.json;
#                           one push to `me` only when a reply or a payment needs a person
#   loop.sh weekly   Thu    hogwarts crm:funnel-weekly → gates, metrics, learn, next-wave
#                           --propose, one "Wave N proposal — approve?" issue; one push
#
# Run by launchd through job-run.sh (engine.json → jobs.sales-daily / jobs.sales-weekly),
# so the run ledger, the supervisor and runs.sh cover it like every other job.
# The wave itself goes out only after the owner's one yes (D-20261202-sales-wave-yes).
set -euo pipefail
mode="${1:-}"
HOGWARTS="${HOGWARTS_DIR:-$HOME/hogwarts}"
STATE="$HOME/.claude/state/sales"
# hogwarts needs pnpm 10 (pnpm 12 refuses its package.json overrides)
export PATH="$HOME/.cache/cf-build/pnpm10:$PATH"
mkdir -p "$STATE"
. "$HOME/.claude/scripts/lib/notify.sh" 2>/dev/null || kun_notify() { :; }

case "$mode" in
  daily)
    pnpm --dir "$HOGWARTS" --silent crm:funnel-today
    need=$(python3 - "$STATE/today.json" <<'PY'
import json, sys
try:
    rows = json.load(open(sys.argv[1])).get("rows", [])
except Exception:
    rows = []
hot = [r for r in rows if r.get("kind") in ("reply", "payment")]
print(len(hot))
PY
)
    if [ "${need:-0}" -gt 0 ]; then
      kun_notify me "Sales — Today" "$need school(s) need a person today (replies or payments). Open Machine → Sales → Today."
    fi
    ;;
  weekly)
    pnpm --dir "$HOGWARTS" --silent crm:funnel-weekly
    kun_notify me "Sales — wave proposal" "This week's numbers and the next wave proposal are ready. Approve in Machine → Sales → Wave."
    ;;
  *)
    echo "usage: loop.sh daily|weekly" >&2
    exit 2
    ;;
esac
