#!/bin/bash
# kun-claude.test.sh — the free lane's retry chain and the check, on stubs (no model is called).
#   bash .claude/scripts/kun-claude.test.sh
# databayt/kun#424 #425 #428 #432: the honest failure reason, the second free model, the parked
# path (the no-Claude drill without touching the real park file), the check that grades a run.
set -u
HERE="$(cd "$(dirname "$0")/../.." && pwd)"
W="$HERE/.claude/bin/kun-claude.sh"
T=$(mktemp -d "${TMPDIR:-/tmp}/kc-test.XXXX"); trap 'rm -rf "$T"' EXIT
mkdir -p "$T/kun/.claude" "$T/park" "$T/work"
cat > "$T/kun/.claude/engine.json" <<'EOF'
{"lanes": {"free": {"model": "free", "runner": "kun-free.sh", "combo": "long", "fallback": "mechanical"},
           "mechanical": {"model": "haiku", "effort": "low"}, "build": {"model": "sonnet", "effort": "medium"}},
 "jobs": {"$lanes": {"t:": "free"}, "t:checked": {"check": "test -f done.txt"}}}
EOF
cat > "$T/harvest.json" <<'EOF'
{"pool_ready": true, "combos": {"long": {"ready": true, "members": ["nous-research/solar", "nous-research/other", "nvidia/nemo", "gemini/flash"]}}}
EOF
# free stub: behaviour by $STUB_FREE; logs which model it was pinned to
cat > "$T/free" <<'EOF'
#!/bin/bash
echo "free ${KUN_FREE_COMBO:-?}" >> "$STUB_LOG"
case "$STUB_FREE" in
  ok) echo '{"type":"result","result":"done","num_turns":3,"modelUsage":{"long":{"contextWindow":200000}}}' ;;
  ratelimit) echo "API Error: 429 rate limit" >&2; exit 1 ;;
  maxturns) echo '{"type":"result","subtype":"error_max_turns","is_error":true,"num_turns":61,"modelUsage":{"long":{"contextWindow":200000}}}'; exit 1 ;;
  second-ok) if [ "$KUN_FREE_COMBO" = nvidia/nemo ]; then echo '{"type":"result","result":"done","num_turns":3}'; else echo "API Error: 429 rate limit" >&2; exit 1; fi ;;
esac
EOF
cat > "$T/claude" <<'EOF'
#!/bin/bash
echo "claude $*" >> "$STUB_LOG"
echo '{"type":"result","result":"plan done","num_turns":2,"total_cost_usd":0.01}'
EOF
chmod +x "$T/free" "$T/claude"
export KUN_DIR="$T/kun" KUN_CLAUDE_REAL="$T/claude" KUN_FREE_BIN="$T/free" KUN_HARVEST="$T/harvest.json" \
       KUN_PARK_DIR="$T/park" RUNS_LEDGER="$T/runs.jsonl" STUB_LOG="$T/log"
unset KUN_CHECK KUN_LANE KUN_FREE_COMBO KUN_FREE_NO_SECOND

fails=0
run() {  # run <job> <free behaviour> → output in $OUT, log in $T/log, ledger rows in $T/runs.jsonl
    : > "$T/log"; : > "$T/runs.jsonl"
    OUT=$(cd "$T/work" && KUN_JOB="$1" STUB_FREE="$2" bash "$W" -p "x" 2>"$T/err"); RC=$?
}
expect() {  # expect <name> <condition…>
    local name="$1"; shift
    if "$@"; then echo "ok   $name"; else echo "FAIL $name"; echo "     log: $(tr '\n' '|' < "$T/log")"; echo "     ledger: $(cat "$T/runs.jsonl")"; fails=$((fails + 1)); fi
}
rows() { python3 -c "import json,sys;print(' '.join(json.loads(l)['status']+':'+json.loads(l)['summary'].split(':')[0] for l in open(sys.argv[1])))" "$T/runs.jsonl"; }

run t:a ok
expect "free ok: one free attempt, no plan" grep -qx "free long" "$T/log"
expect "free ok: exit 0, result printed" test "$RC" = 0 -a "$OUT" = done

run t:a maxturns
expect "max turns is named, not contextWindow" grep -q "fallback: max turns (61)" "$T/runs.jsonl"
expect "max turns with a fallback at hand: no second try" bash -c "! grep -q 'free nvidia' '$T/log'"
expect "then the plan fallback on haiku" grep -q "claude .*--model haiku" "$T/log"
expect "two ledger rows" test "$(wc -l < "$T/runs.jsonl" | tr -d ' ')" = 2

run t:a ratelimit
expect "a quick failure tries the second model first" grep -qx "free nvidia/nemo" "$T/log"
expect "then the plan fallback on haiku" grep -q "claude .*--model haiku" "$T/log"
expect "three ledger rows" test "$(wc -l < "$T/runs.jsonl" | tr -d ' ')" = 3

run t:a second-ok
expect "second model succeeds: no plan run" bash -c "! grep -q '^claude' '$T/log'"
expect "second model succeeds: exit 0" test "$RC" = 0

# Claude parked (a stub park dir, never the real one): both free tries run, no plan fallback
python3 -c "import json,time;json.dump({'until':time.time()+3600,'reason':'test','at':time.time()},open('$T/park/_plan.json','w'))"
run t:a maxturns
expect "parked: second free try still runs" grep -qx "free nvidia/nemo" "$T/log"
expect "parked: no plan run" bash -c "! grep -q '^claude' '$T/log'"
expect "parked: fails with a reason" bash -c "test $RC != 0 && grep -q 'Claude parked until' '$T/runs.jsonl'"
run b:a ok   # a plan job while parked still exits 75
expect "parked: a plan job exits 75" test "$RC" = 75
rm -f "$T/park/_plan.json"

# KUN_FREE_NO_SECOND / no ready pool: straight to the fallback, as before
KUN_FREE_NO_SECOND=1 run t:a maxturns
expect "no second when switched off" bash -c "! grep -q 'free nvidia' '$T/log' && grep -q '^claude' '$T/log'"

# KUN_NO_FALLBACK (kun-free-work): two free tries, never the plan
KUN_NO_FALLBACK=1 run t:a maxturns
expect "no fallback: second free try, no plan run" bash -c "grep -q 'free nvidia/nemo' '$T/log' && ! grep -q '^claude' '$T/log' && test $RC != 0"

# the check
run t:checked ok
expect "check fails → free retry chain" grep -q '"check": "fail"' "$T/runs.jsonl"
expect "check fail reason in the ledger" grep -q 'check failed: test -f done.txt' "$T/runs.jsonl"
touch "$T/work/done.txt"
run t:checked ok
expect "check passes → ok row with check pass" bash -c "grep -q '\"check\": \"pass\"' '$T/runs.jsonl' && test $RC = 0"
rm -f "$T/work/done.txt"
run b:plain ok
expect "no check declared → no check field" bash -c "! grep -q '\"check\"' '$T/runs.jsonl'"
KUN_CHECK="false" run b:plain ok
expect "a plan run with a failing check exits non-zero" bash -c "test $RC != 0 && grep -q '\"status\": \"fail\"' '$T/runs.jsonl'"

[ "$fails" = 0 ] && echo "all passed" || { echo "$fails failed"; exit 1; }
