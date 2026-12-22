#!/bin/bash
# The sales department's silent jobs — 0 tokens, ids and counts only in the log, never sends to anyone.
#
#   loop.sh daily    07:00  hogwarts crm:funnel-today → ~/.claude/state/sales/today.json;
#                           one push to `me` only when a reply or a payment needs a person
#   loop.sh weekly   Thu    hogwarts crm:funnel-weekly → gates, metrics, learn; one push.
#                           The clock draws its own schools, so there is no batch to approve
#   loop.sh funding    Mon  funding:wave --propose (sponsors + funding, every beneficiary);
#                           says which batch waits for a yes and draws the next; stops at two
#   loop.sh businesses Tue  sales:leads discover → audit → email drafts + 20 calls (Databayt); no board write
#   loop.sh hosts      Wed  mkan crm:outreach first-touch drafts into its own file; no --apply
#
# Run by launchd through job-run.sh (engine.json → jobs.sales-*),
# so the run ledger, the supervisor and runs.sh cover it like every other job.
# The wave itself goes out only after the owner's one yes (D-20261202-sales-wave-yes).
set -euo pipefail
mode="${1:-}"
HOGWARTS="${HOGWARTS_DIR:-$HOME/hogwarts}"
MKAN="${MKAN_DIR:-$HOME/mkan}"
KUN="${KUN_DIR:-$HOME/kun}"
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
    kun_notify me "Sales — this week" "This week's sales numbers are ready in Machine → Sales. The email clock draws its own schools: nothing to approve."
    ;;
  funding)
    waiting=$(node -e '
      const fs = require("fs"), dir = process.argv[1]
      const files = (fs.existsSync(dir) ? fs.readdirSync(dir) : []).filter((f) => /^f\d+\.proposal\.json$/.test(f)).sort((a, b) => Number(a.slice(1).split(".")[0]) - Number(b.slice(1).split(".")[0]))
      console.log(files.filter((f) => !JSON.parse(fs.readFileSync(`${dir}/${f}`, "utf8")).approved).map((f) => f.split(".")[0]).join(" "))
    ' "${FUNDING_HOME:-$KUN/jobs/funding}/waves")
    if [ -n "$waiting" ]; then
      echo "funding: waiting for a yes: $waiting"
      kun_notify me "Sales — funding" "Funding batch $waiting waits for your yes (sponsors, investors, grants)."
      # One more batch may be drawn behind the one that waits; a third would only pile up.
      if [ "$(echo "$waiting" | wc -w)" -ge 2 ]; then
        echo "funding: two batches already wait; nothing new drawn"
        exit 0
      fi
    fi
    if ! out=$(pnpm --dir "$KUN" --silent funding:wave --propose 2>&1); then
      echo "$out"
      case "$out" in *"no candidate programs left"*) exit 0 ;; *) exit 1 ;; esac
    fi
    echo "$out"
    kun_notify me "Sales — funding" "Ten programmes are drawn for your yes (sponsors, investors, grants)."
    ;;
  businesses)
    # OpenStreetMap often refuses a long query run: draft from the leads already held.
    pnpm --dir "$KUN" --silent sales:leads discover --city all || echo "businesses: discovery refused, using the leads already held"
    pnpm --dir "$KUN" --silent sales:leads audit --city all
    pnpm --dir "$KUN" --silent sales:leads draft --city all --carded
    kun_notify me "Sales — businesses" "Databayt's email drafts and this week's 20 calls are in kun jobs/packets/sales. Nothing was sent."
    ;;
  hosts)
    # The drafts name hosts and their numbers: keep them out of the job log, print the count line only.
    if ! out=$(pnpm --dir "$MKAN" --silent crm:outreach --type=first-touch --out=scripts/crm/.data/outreach-weekly-drafts.json 2>&1); then
      echo "$out" | tail -n 1
      exit 1
    fi
    summary=$(echo "$out" | grep "ready to send" || echo "hosts: drafts written")
    echo "$summary"
    case "$summary" in *" 0 ready to send"*) ;; *) kun_notify me "Sales — hosts" "Mkan host drafts wait in mkan scripts/crm/.data/outreach-weekly-drafts.json. Nothing was sent." ;; esac
    ;;
  *)
    echo "usage: loop.sh daily|weekly|funding|businesses|hosts" >&2
    exit 2
    ;;
esac
