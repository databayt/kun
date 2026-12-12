#!/bin/bash
# kun-claude — the one door for every headless `claude -p` run. Drop-in for `claude`:
#
#   ~/.claude/bin/kun-claude.sh -p "…" --model sonnet --max-turns 20
#   KUN_JOB=seek:tailor ~/.claude/bin/kun-claude.sh -p "…"     # name the job explicitly
#
# What it adds, nothing else changes for the caller:
#   1. a ledger line in ~/.claude/logs/runs.jsonl: job, model, effort, tokens, cost_usd,
#      turns, duration, ok — the only record of what the Max pool spends on loops
#   2. an optional daily cap: engine.json → jobs.<job>.claude_runs_per_day (exit 75 when hit)
#   3. an optional budget: engine.json → jobs.<job>.claude_budget {window_hours, window_usd,
#      week_usd} — the job's own ledger cost (notional USD, tracks model price) in a rolling
#      window and in 7 days; over it → exit 75 and a park file saying until when (2026-11-07)
#   4. the plan's limit: a run that dies on "You've hit your weekly limit · resets 5pm (…)" exits
#      75 (not 1) and parks EVERY headless job until that reset — a loop no longer burns runs on
#      6-second failures. Park files: ~/.claude/state/claude-park/{_plan,<job>}.json {until, reason}
#   5. the lane (2026-11-14): a caller that names no --model gets its lane's model and effort
#      (engine.json → lanes, jobs.$lanes), so no loop inherits the saved session default; the
#      ledger line carries lane, model (asked) and model_actual (what answered)
#   6. no Fable unattended: a run that would land on a fable model exits 75 before it starts —
#      `claude -p` bills Fable to usage credits without asking
#   7. the free lane (2026-11-24): a job on lane `free` (engine.json → lanes.free) runs through
#      kun-free.sh — Claude Code on the free pool (OmniRoute) or Nous, $0 — instead of the Max
#      plan. No --model is passed; the plan's park does not block it (the lane exists to keep
#      working when Max is limited). A failed run (non-zero, 429/rate-limit/context errors, empty
#      result) retries ONCE on lanes.free.fallback through the normal claude path; both attempts
#      get a ledger row. Own data and internal output only — client data and secrets never go free.
#      Since 2026-12-12 (databayt/kun#425) a failed free run first tries ONE other pool model (the
#      class's first member from another provider), then the fallback lane; while Max is parked
#      the second free try still runs and only the plan fallback waits. With a fallback at hand
#      the second try is skipped after a max-turns stop or a first attempt over 5 minutes.
#   8. the check (2026-12-12, databayt/kun#428): engine.json → jobs.<job>.check (or $KUN_CHECK), a
#      shell command run in the caller's folder after a run that exited 0. It grades the output:
#      a failing check fails the run (and sends a free run down its retry chain); the ledger row
#      carries check: pass|fail. A job without a check is graded on its exit code, as before.
# Output contract: text mode (the default) still prints only the result text on stdout;
# a caller that passes --output-format json gets the JSON untouched; stream-json is passed
# through unparsed (logged without tokens). Exit code is claude's own, except 75 (capped/parked).
# Job name: $KUN_JOB, else derived from the calling script (seek/tailor.ts → seek:tailor).
# Readers: .claude/scripts/runs.sh --spend. Orchestration plan phase 2, 2026-11-01.

CLAUDE_BIN="${KUN_CLAUDE_REAL:-$(command -v claude)}"
LEDGER="${RUNS_LEDGER:-$HOME/.claude/logs/runs.jsonl}"
ENGINE="${KUN_DIR:-$HOME/kun}/.claude/engine.json"
[ -n "$CLAUDE_BIN" ] || { echo "kun-claude: claude not on PATH" >&2; exit 127; }

JOB="${KUN_JOB:-}"; JOB_SOURCE=env
if [ -z "$JOB" ]; then
    JOB_SOURCE=parent
    PARENT=$(ps -o args= -p "$PPID" 2>/dev/null)
    JOB=$(printf '%s' "$PARENT" | grep -oE '[A-Za-z0-9_-]+/[A-Za-z0-9_.-]+\.(ts|mjs|js|sh|py)' | tail -1 \
        | sed -E 's/\.(ts|mjs|js|sh|py)$//; s#/#:#')
    [ -n "$JOB" ] || { JOB="adhoc"; JOB_SOURCE=adhoc; }
fi
# Children see both: KUN_JOB names the run in the ledger; KUN_HEADLESS tells the
# context hooks (SessionStart briefs, reports table, prompt router) to stay silent —
# they fire under `claude -p` too, and a headless run has nobody to read them.
export KUN_JOB="$JOB" KUN_HEADLESS=1

MODEL="default"; EFFORT="default"; FORMAT="text"; prev=""
for a in "$@"; do
    case "$prev" in
        --model) MODEL="$a" ;;
        --effort) EFFORT="$a" ;;
        --output-format) FORMAT="$a" ;;
    esac
    case "$a" in
        --model=*) MODEL="${a#--model=}" ;;
        --effort=*) EFFORT="${a#--effort=}" ;;
        --output-format=*) FORMAT="${a#--output-format=}" ;;
    esac
    prev="$a"
done
[ "$EFFORT" = "default" ] && [ -n "${CLAUDE_CODE_EFFORT_LEVEL:-}" ] && EFFORT="$CLAUDE_CODE_EFFORT_LEVEL"

# The lane (engine.json → lanes + jobs.$lanes, 2026-11-14): a run whose caller names no
# model takes its lane's, so no loop inherits the saved session default. That default is a
# person's choice for attended work — the day it was set to Fable, every unnamed loop would
# have billed usage credits, which `claude -p` does without asking. First match wins: the
# KUN_LANE (a caller naming a lane), the job's own `lane`, the longest $lanes prefix,
# $lane_default. With engine.json unreadable
# the run still gets a named model (sonnet) — never the saved default. A caller that names
# its own model is recorded as lane `caller`: the lane did not choose that run's model.
LANE_INFO=$(python3 - "$ENGINE" "$JOB" <<'PY' 2>/dev/null
import json, os, sys
try: e = json.load(open(sys.argv[1]))
except Exception: e = {}
jobs = e.get("jobs") or {}; lanes = e.get("lanes") or {}; job = sys.argv[2]
entry = jobs.get(job) or jobs.get(job.replace(":", "-")) or {}
lane = entry.get("lane") if isinstance(entry, dict) else None
# KUN_LANE: the caller names a lane instead of a model (gabriel run --lane judge). Only a
# lane that has a model counts; anything else falls through to the job's own.
forced = os.environ.get("KUN_LANE") or ""
if isinstance(lanes.get(forced), dict) and lanes[forced].get("model"):
    lane = forced
if not lane:
    pref = jobs.get("$lanes") or {}
    hits = [p for p in pref if job.startswith(p)]
    lane = pref[max(hits, key=len)] if hits else jobs.get("$lane_default") or "build"
l = lanes.get(lane) if isinstance(lanes.get(lane), dict) else {}
# A lane with a `runner` (free → kun-free.sh) also names its pool combo and the lane a failed
# run falls back to; the fallback's own model and effort travel on the same line (2026-11-24).
fb = l.get("fallback") or ""; f = lanes.get(fb) if isinstance(lanes.get(fb), dict) else {}
print(lane, l.get("model") or "-", l.get("effort") or "-", l.get("runner") or "-", l.get("combo") or "-",
      fb or "-", f.get("model") or "-", f.get("effort") or "-")
PY
)
read -r LANE LANE_MODEL LANE_EFFORT LANE_RUNNER FREE_COMBO FB_LANE FB_MODEL FB_EFFORT <<EOF
${LANE_INFO:-build sonnet medium}
EOF
[ -n "$LANE" ] || LANE=build
{ [ -z "$LANE_MODEL" ] || [ "$LANE_MODEL" = "-" ]; } && LANE_MODEL=sonnet
[ "$LANE_EFFORT" = "-" ] && LANE_EFFORT=""
RUNNER=claude; FREE_BIN=""; FREE_PARKED=""
if [ "$MODEL" = "default" ] && [ "$LANE" = free ] && [ "${LANE_RUNNER:--}" != "-" ]; then
    # The free lane (2026-11-24): the lane's "model" is not a model name — kun-free.sh picks the
    # model from the pool combo. No --model or --effort goes to claude; the lane stays `free`.
    RUNNER=free; MODEL=free; EFFORT=default
    FREE_BIN="${KUN_FREE_BIN:-$(dirname "$0")/$LANE_RUNNER}"
    [ "${FREE_COMBO:--}" = "-" ] && FREE_COMBO=code
    if [ "${FB_MODEL:--}" = "-" ]; then FB_LANE=mechanical; FB_MODEL=haiku; FB_EFFORT=low; fi
    [ "${FB_EFFORT:--}" = "-" ] && FB_EFFORT=""
elif [ "$MODEL" = "default" ]; then
    [ "$LANE" = free ] && { LANE=build; LANE_MODEL=sonnet; LANE_EFFORT=medium; }  # a free lane with no runner: never --model free
    MODEL="$LANE_MODEL"; set -- "$@" --model "$MODEL"
    # Effort follows the lane only when the lane also chose the model: a caller that named
    # its own model keeps the effort that model is configured with.
    if [ "$EFFORT" = "default" ] && [ -n "$LANE_EFFORT" ]; then
        EFFORT="$LANE_EFFORT"; set -- "$@" --effort "$EFFORT"
    fi
else
    LANE=caller
fi

# Daily cap (only when engine.json declares one for this job).
# the cap lives on the job's engine.json entry: by run name (seek:tailor) or by its launchd
# job name with ':' → '-' (captain:weekly → jobs.captain-weekly)
CAP=$(python3 -c "import json,sys;j=json.load(open('$ENGINE')).get('jobs',{});e=j.get(sys.argv[1]) or j.get(sys.argv[1].replace(':','-')) or {};print(e.get('claude_runs_per_day',''))" "$JOB" 2>/dev/null)
if [ -n "$CAP" ] && [ -f "$LEDGER" ]; then
    USED=$(python3 - "$LEDGER" "$JOB" <<'PY' 2>/dev/null
import json, sys, time
today = time.strftime("%Y-%m-%d", time.gmtime()); n = 0
for line in open(sys.argv[1]):
    try: e = json.loads(line)
    except Exception: continue
    if e.get("job") == sys.argv[2] and e.get("kind") == "claude" and e.get("ts", "").startswith(today): n += 1
print(n)
PY
)
    if [ "${USED:-0}" -ge "$CAP" ]; then
        echo "kun-claude: $JOB hit its daily cap ($USED/$CAP claude runs) — engine.json jobs.$JOB.claude_runs_per_day" >&2
        exit 75
    fi
fi

# Parked (the plan's limit, for every job) or over this job's budget: exit 75 before a run starts.
PARK_DIR="${KUN_PARK_DIR:-$HOME/.claude/state/claude-park}"
PARKED=$(python3 - "$PARK_DIR" "$JOB" "$ENGINE" "$LEDGER" <<'PY' 2>/dev/null
import json, os, sys, time, datetime
park_dir, job, engine, ledger = sys.argv[1:5]
now = time.time()
def iso(t): return datetime.datetime.fromtimestamp(t, datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
# 1. the plan's own limit, written by the run that hit it
try:
    p = json.load(open(os.path.join(park_dir, "_plan.json")))
    if float(p.get("until", 0)) > now:
        print(f"{iso(float(p['until']))}\tplan limit: {p.get('reason', '')}"); sys.exit(0)
except Exception:
    pass
# 2. this job's budget
try:
    jobs = json.load(open(engine)).get("jobs", {})
    b = (jobs.get(job) or jobs.get(job.replace(":", "-")) or {}).get("claude_budget") or {}
except Exception:
    b = {}
if not b or not os.path.exists(ledger):
    sys.exit(0)
wh = float(b.get("window_hours", 5)); wu = b.get("window_usd"); ku = b.get("week_usd")
# A plan-limit hit in the last 7 days halves the budget: the pool is tighter than it looked.
try:
    hit = float(json.load(open(os.path.join(park_dir, "_plan.json"))).get("at", 0))
except Exception:
    hit = 0
scale = 0.5 if hit and now - hit < 7 * 86400 else 1.0
runs = []
for line in open(ledger):
    try: e = json.loads(line)
    except Exception: continue
    if e.get("job") != job or e.get("kind") != "claude": continue
    try: t = datetime.datetime.strptime(e["ts"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=datetime.timezone.utc).timestamp()
    except Exception: continue
    if now - t < 7 * 86400: runs.append((t, float(e.get("cost_usd") or 0)))
def over(limit, span):
    if limit is None: return None
    inside = sorted(r for r in runs if now - r[0] < span)
    total = sum(c for _, c in inside)
    if total < float(limit) * scale: return None
    # Free again once enough of the oldest runs leave the window.
    need = total - float(limit) * scale
    for t, c in inside:
        need -= c
        if need < 0: return t + span
    return now + span
for limit, span, name in ((wu, wh * 3600, f"{wh:g} h"), (ku, 7 * 86400, "7 days")):
    until = over(limit, span)
    if until:
        until = max(until, now + 60)
        reason = f"budget: {job} spent its {name} share (${float(limit) * scale:g}{' — halved after a plan-limit hit' if scale < 1 else ''})"
        os.makedirs(park_dir, exist_ok=True)
        json.dump({"until": until, "reason": reason, "at": now}, open(os.path.join(park_dir, job.replace(":", "-").replace("/", "-") + ".json"), "w"))
        print(f"{iso(until)}\t{reason}"); sys.exit(0)
PY
)
if [ -n "$PARKED" ] && [ "$RUNNER" = free ]; then
    # The free lane runs while Max is parked; only its fallback to the plan waits for the park.
    FREE_PARKED="$PARKED"; PARKED=""
fi
if [ -n "$PARKED" ]; then
    echo "kun-claude: $JOB parked until ${PARKED%%	*} — ${PARKED#*	}" >&2
    exit 75
fi

record() {  # record <exit> <json-file-or-empty> <started-epoch> [summary] [free → cost 0]
    python3 - "$LEDGER" "$JOB" "$MODEL" "$EFFORT" "$1" "$2" "$3" "$JOB_SOURCE" "$LANE" "${4:-}" "${5:-}" <<'PY' 2>/dev/null || true
import json, os, sys, time
ledger, job, model, effort, rc, jf, started, source, lane, note, free = sys.argv[1:12]
r = {}
if jf and os.path.exists(jf):
    try:
        r = json.load(open(jf))
        if isinstance(r, list):  # some versions emit an array of events
            r = next((x for x in reversed(r) if x.get("type") == "result"), {})
    except Exception:
        r = {}
u = r.get("usage") or {}
tokens = sum(int(u.get(k) or 0) for k in ("input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"))
ok = rc == "0" and not r.get("is_error")
check = os.environ.get("KUN_CHECK_STATE") or ""
# `model` is what the run was ASKED for (an alias, since the lane fill never "default");
# model_actual is what answered, from the result's per-model usage — the heaviest model
# when subagents ran on others. Empty when the CLI's JSON carries no modelUsage.
mu = r.get("modelUsage") if isinstance(r.get("modelUsage"), dict) else {}
def weight(v):
    if not isinstance(v, dict): return 0
    return float(v.get("costUSD") or 0) or sum(float(v.get(k) or 0) for k in ("inputTokens", "outputTokens", "cacheReadInputTokens", "cacheCreationInputTokens"))
actual = max(mu, key=lambda k: weight(mu[k])) if mu else ""
def failure(rc, r):
    # Why it failed, in one line: the result's own error text, else the last line claude wrote to stderr.
    why = str(r.get("result") or "").strip() if r.get("is_error") else ""
    if not why:
        try:
            lines = [l.strip() for l in open(os.environ.get("KUN_ERRF", "")).read().splitlines() if l.strip()]
            why = lines[-1] if lines else ""
        except Exception:
            why = ""
    why = " ".join(why.split())[:200]
    return f"claude exit {rc}: {why}" if why else f"claude exit {rc}"
line = {"ts": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "kind": "claude", "job": job, "job_source": source,
        "status": "ok" if ok else "fail", "lane": lane, "model": model, "model_actual": actual, "effort": effort,
        "tokens": tokens, "output_tokens": int(u.get("output_tokens") or 0),
        # fresh = input + cache writes + output (what a run really costs); cache_read = context
        # re-read every turn (cheap per token). The first Monday routine: 120K fresh, 2.15M cached.
        "fresh_tokens": int(u.get("input_tokens") or 0) + int(u.get("cache_creation_input_tokens") or 0) + int(u.get("output_tokens") or 0),
        "cache_read_tokens": int(u.get("cache_read_input_tokens") or 0),
        "cost_usd": 0 if free else round(float(r.get("total_cost_usd") or 0), 4), "turns": r.get("num_turns"),
        "duration_s": round(time.time() - float(started)), "summary": note or ("" if ok else failure(rc, r)),
        "needs_human": False}
if check: line["check"] = check
os.makedirs(os.path.dirname(ledger), exist_ok=True)
with open(ledger, "a") as f:
    f.write(json.dumps(line) + "\n")
PY
}

# Fable never runs unattended. `claude -p` bills it to usage credits with no consent prompt,
# and the billing rule is subscription-only — so a headless run that would land on it (named
# by the caller, or by a lane) is handed back, not run. Exit 75 is the code callers already
# treat as "parked": the sprint runner returns the prompt to pending and it does not count
# toward its circuit breaker. Fable is for sessions a person opens by hand.
case "$(printf '%s' "$MODEL" | tr '[:upper:]' '[:lower:]')" in
    *fable* | *mythos*)
        echo "kun-claude: $JOB asked for $MODEL — Fable does not run unattended (it bills usage credits). Name opus, sonnet or haiku, or give the job a lane in engine.json → jobs.\$lanes." >&2
        record 75 "" "$(date +%s)" "refused: $MODEL in an unattended run"
        exit 75 ;;
esac

# The free lane's fallback is a claude run too: never Fable. No fallback beats a refused one.
case "$(printf '%s' "${FB_MODEL:-}" | tr '[:upper:]' '[:lower:]')" in
    *fable* | *mythos*) FB_MODEL="" ;;
esac

# The advisor tool is a second model: settings.json advisorModel ("fable" for attended work) rides into
# every headless run, so a pinned sonnet run still billed Fable through it (queue:378, 2026-12-12,
# databayt/kun#376). Unattended runs pin the advisor to sonnet; this --settings layer overrides the user file.
set -- "$@" --settings '{"advisorModel":"sonnet"}'

# Lean mode: no MCP servers, no skill listing. Measured 2026-11-01 on a one-word haiku
# reply: 50.3K → 28.7K tokens (-43%). (--bare would cut more but drops OAuth → API billing.)
# Since 2026-11-14 lean is the DEFAULT for a headless run; the jobs that need skills, a
# Workflow or MCP tools are the listed exception (engine.json → jobs.$full prefixes). A
# caller overrides either way with KUN_LEAN=1 / KUN_LEAN=0. With engine.json unreadable the
# run stays full: losing a skill silently is worse than paying for the listing.
if [ -z "${KUN_LEAN:-}" ]; then
    KUN_LEAN=$(python3 -c "
import json, sys
j = json.load(open('$ENGINE')).get('jobs', {}); job = sys.argv[1]
if '\$full' in j: print(0 if any(job.startswith(x) for x in j['\$full']) else 1)
else: print(1 if any(job.startswith(x) for x in j.get('\$lean', [])) else 0)" "$JOB" 2>/dev/null)
fi
if [ "${KUN_LEAN:-0}" = 1 ]; then
    EMPTY_MCP="$HOME/.claude/.kun-empty-mcp.json"
    [ -f "$EMPTY_MCP" ] || echo '{"mcpServers":{}}' > "$EMPTY_MCP"
    set -- "$@" --strict-mcp-config --mcp-config "$EMPTY_MCP" --disable-slash-commands
fi

# The plan's limit ("You've hit your weekly limit · resets 5pm (Africa/Kigali)"): park every headless
# job until the reset and exit 75, so callers give their work back instead of counting a failure.
# Matched only on a run that failed or barely ran — a session's own summary may say "limit".
limit_check() {  # limit_check <rc> <json-file> → prints 75 when the plan's limit stopped the run
    python3 - "$1" "$2" "$PARK_DIR" "$JOB" <<'PY' 2>/dev/null
import json, os, re, sys, time, datetime
rc, jf, park_dir, job = sys.argv[1:5]
raw = open(jf).read() if jf and os.path.exists(jf) else ""
try:
    r = json.loads(raw)
    if isinstance(r, list): r = next((x for x in reversed(r) if x.get("type") == "result"), {})
except Exception:
    r = {}
text = str(r.get("result") or raw)[-2000:]
if not re.search(r"hit your [\w -]{0,30}limit|usage limit reached|limit reached[^\n]{0,40}reset|out of extra usage", text, re.I):
    sys.exit(0)
if not (rc != "0" or r.get("is_error") or (r.get("num_turns") or 0) <= 2):
    sys.exit(0)
now = time.time(); until = now + 3600
m = re.search(r"resets\s+(?:(?P<mon>[A-Z][a-z]{2})\w*\s+(?P<day>\d{1,2}),?\s+(?:at\s+)?)?(?P<h>\d{1,2})(?::(?P<mi>\d{2}))?\s*(?P<ap>am|pm)?\s*(?:\((?P<tz>[A-Za-z_]+/[A-Za-z_]+)\))?", text, re.I)
if m:
    try:
        from zoneinfo import ZoneInfo
        tz = ZoneInfo(m["tz"]) if m["tz"] else None
        local = datetime.datetime.now(tz) if tz else datetime.datetime.now().astimezone()
        h = int(m["h"]); mi = int(m["mi"] or 0); ap = (m["ap"] or "").lower()
        if ap == "pm" and h < 12: h += 12
        if ap == "am" and h == 12: h = 0
        if m["mon"]:
            month = datetime.datetime.strptime(m["mon"][:3], "%b").month
            dt = local.replace(month=month, day=int(m["day"]), hour=h, minute=mi, second=0, microsecond=0)
            if dt < local - datetime.timedelta(days=1): dt = dt.replace(year=dt.year + 1)
        else:
            dt = local.replace(hour=h, minute=mi, second=0, microsecond=0)
            if dt <= local: dt += datetime.timedelta(days=1)
        until = dt.timestamp() + 120  # two minutes past the reset
    except Exception:
        pass
os.makedirs(park_dir, exist_ok=True)
reason = re.sub(r"\s+", " ", (m.group(0) if m else text.strip()[:120]))
json.dump({"until": until, "reason": reason, "at": now, "job": job}, open(os.path.join(park_dir, "_plan.json"), "w"))
print(75)
PY
}

# The free lane's run and its one retry (2026-11-24). attempt runs the chosen binary; the
# free attempt's output is held until it is known to be good, so a retry never prints twice.
# FB_ARGS = the same args on the fallback lane's model (the caller named neither model nor
# effort, or the free lane would not have been chosen).
FB_ARGS=("$@")
if [ -n "${FB_MODEL:-}" ] && [ "$FB_MODEL" != "-" ]; then
    FB_ARGS+=(--model "$FB_MODEL")
    [ "$EFFORT" = "default" ] && [ -n "${FB_EFFORT:-}" ] && FB_ARGS+=(--effort "$FB_EFFORT")
fi
attempt() {  # attempt <free|claude> <claude args…>
    local kind="$1"; shift
    : > "$ERRF"  # this attempt's stderr only: a retry is judged on its own errors
    # Two API retries, not claude's default ten: a dead pool must reach the fallback in seconds.
    # stderr still reaches the caller; a copy goes to $ERRF so a failed run's ledger row can say why.
    if [ "$kind" = free ]; then CLAUDE_CODE_MAX_RETRIES="${CLAUDE_CODE_MAX_RETRIES:-2}" KUN_FREE_COMBO="${KUN_FREE_COMBO:-$FREE_COMBO}" "$FREE_BIN" "$@" 2> >(tee -a "$ERRF" >&2)
    else "$CLAUDE_BIN" "$@" 2> >(tee -a "$ERRF" >&2); fi
}
free_failure() {  # free_failure <rc> <json-file> → why a free run must retry; prints nothing when it is good
    python3 - "$1" "$2" <<'PY' 2>/dev/null
import json, os, re, sys
rc, jf = sys.argv[1:3]
raw = open(jf).read() if jf and os.path.exists(jf) else ""
try:
    r = json.loads(raw)
    if isinstance(r, list): r = next((x for x in reversed(r) if x.get("type") == "result"), {})
except Exception:
    r = {}
res = str(r.get("result") or "")
# The result text and this attempt's stderr, never the raw JSON once it parsed: its modelUsage
# carries a `contextWindow` key on every run, which read as a context overflow on 12-10/11 when
# the runs had really stopped at --max-turns (databayt/kun#424).
try:
    err = "\n".join(open(os.environ.get("KUN_ERRF", "")).read().splitlines()[-20:])
except Exception:
    err = ""
text = ((res if r else raw)[-2000:] + "\n" + err)
if r.get("subtype") == "error_max_turns":
    print(f"max turns ({r.get('num_turns')})"); sys.exit(0)
bad = re.search(r"\b429\b|rate.?limit|too many requests|context.{0,20}(length|window)|maximum context|prompt is too long|overloaded|quota", text, re.I)
if rc != "0": print(f"exit {rc}" + (f" ({bad.group(0)})" if bad else ""))
elif r.get("is_error"): print("error result" + (f" ({bad.group(0)})" if bad else ""))
elif not res.strip(): print("empty result")
elif bad and (r.get("num_turns") or 0) <= 1 and len(res) < 400: print(bad.group(0))
PY
}
to_fallback() {  # to_fallback <why> — the free attempt is ledgered as failed; the next run is the fallback lane's
    record "$RC" "${TMP:-}" "$STARTED" "free→fallback: $1" free
    echo "kun-claude: $JOB free lane failed ($1) — retrying once on $FB_LANE ($FB_MODEL)" >&2
    RUNNER=claude; LANE="$FB_LANE"; MODEL="$FB_MODEL"; EFFORT="${FB_EFFORT:-default}"; NOTE="free→fallback"
    STARTED=$(date +%s)
}
# KUN_NO_FALLBACK=1: the caller is a person's session that reviews the result itself
# (kun-free-work.sh) — a failed free run comes back failed instead of spending the plan.
can_fall_back() { [ -n "${FB_MODEL:-}" ] && [ -z "$FREE_PARKED" ] && [ -z "${KUN_NO_FALLBACK:-}" ]; }

# The second free try (databayt/kun#425): one other model of the same class, from another
# provider, pinned through the pool — the class itself already fails over on quota, so retrying
# the class would repeat the same model. Nothing when the pool is not ready.
second_model() {
    [ -z "${KUN_FREE_NO_SECOND:-}" ] || return 0
    python3 - "${KUN_HARVEST:-$HOME/.claude/state/harvest.json}" "${KUN_FREE_COMBO:-$FREE_COMBO}" <<'PY' 2>/dev/null
import json, sys
try: h = json.load(open(sys.argv[1]))
except Exception: sys.exit(0)
c = (h.get("combos") or {}).get(sys.argv[2]) or {}
m = c.get("members") or []
if not h.get("pool_ready") or not c.get("ready") or len(m) < 2: sys.exit(0)
first = m[0].split("/")[0]
print(next((x for x in m[1:] if x.split("/")[0] != first), ""))
PY
}

# The check (databayt/kun#428): the job's own test of its output, run after an exit-0 attempt.
CHECK_CMD="${KUN_CHECK:-$(python3 -c "import json,sys;j=json.load(open('$ENGINE')).get('jobs',{});e=j.get(sys.argv[1]) or j.get(sys.argv[1].replace(':','-')) or {};print(e.get('check','') if isinstance(e,dict) else '')" "$JOB" 2>/dev/null)}"
graded() {  # sets CHECK_STATE (pass|fail|"") and CHECK_WHY; a failed check makes RC 1
    CHECK_STATE=""; CHECK_WHY=""
    if [ -n "$CHECK_CMD" ] && [ "$RC" = 0 ]; then
        local T=(); command -v timeout >/dev/null 2>&1 && T=(timeout "${KUN_CHECK_TIMEOUT:-600}")  # macOS may lack it
        if ${T[@]+"${T[@]}"} bash -c "$CHECK_CMD" </dev/null >>"$ERRF" 2>&1; then CHECK_STATE=pass
        else CHECK_STATE=fail; CHECK_WHY="check failed: $(printf '%s' "$CHECK_CMD" | cut -c1-80)"; RC=1; fi
    fi
    export KUN_CHECK_STATE="$CHECK_STATE"
}
why_failed() { if [ "$CHECK_STATE" = fail ]; then echo "$CHECK_WHY"; else free_failure "$RC" "$TMP"; fi; }

# run_all [extra args] — MAIN (the caller's args) plus the extras: the run, then for the free
# lane a second free model, then the plan's fallback lane (not while Max is parked).
# Leaves RC, and the last attempt's output in $TMP.
run_all() {
    attempt "$RUNNER" "${MAIN[@]}" "$@" > "$TMP"; RC=$?; graded
    if [ "$RUNNER" != free ]; then
        [ "$CHECK_STATE" = fail ] && NOTE="$CHECK_WHY"
        return 0
    fi
    WHY=$(why_failed); [ -n "$WHY" ] || return 0
    # The second try costs a whole run. When the plan can still rescue it, skip it after a
    # max-turns stop (another model under the same cap mostly stops there too) or a long first
    # attempt (seek:google failed after 575 s under a 20-minute caller timeout: two free runs and
    # Haiku would not fit). Parked, or with no fallback, the second try is the only rescue left.
    SECOND=""
    if ! can_fall_back || { [ "${WHY#max turns}" = "$WHY" ] && [ $(( $(date +%s) - STARTED )) -lt "${KUN_FREE_SECOND_WITHIN:-300}" ]; }; then
        SECOND=$(second_model)
    fi
    if [ -n "$SECOND" ]; then
        record "$RC" "$TMP" "$STARTED" "free→second ($SECOND): $WHY" free
        echo "kun-claude: $JOB free lane failed ($WHY) — trying once more on $SECOND" >&2
        STARTED=$(date +%s); NOTE="free second: $SECOND"
        KUN_FREE_ROUTE=pool KUN_FREE_COMBO="$SECOND" attempt free "${MAIN[@]}" "$@" > "$TMP"; RC=$?; graded
        WHY=$(why_failed); [ -n "$WHY" ] || return 0
    fi
    if can_fall_back; then
        to_fallback "$WHY"; attempt claude "${FB_ARGS[@]}" "$@" > "$TMP"; RC=$?; graded
        [ "$CHECK_STATE" = fail ] && NOTE="free→fallback: $CHECK_WHY"
    else
        NOTE="free failed ($WHY)${FREE_PARKED:+; Claude parked until ${FREE_PARKED%%	*}, no plan fallback}"
        echo "kun-claude: $JOB $NOTE" >&2
        [ "$RC" = 0 ] && RC=1
    fi
}

NOTE=""
STARTED=$(date +%s)
ERRF=$(mktemp -t kun-claude-err.XXXXXX); export KUN_ERRF="$ERRF"
trap 'rm -f "$ERRF"' EXIT
case "$FORMAT" in
    stream-json)
        attempt "$RUNNER" "$@"; RC=$?
        if [ "$RUNNER" = free ] && [ "$RC" != 0 ] && can_fall_back; then
            TMP=""; to_fallback "exit $RC"; attempt claude "${FB_ARGS[@]}"; RC=$?
        fi
        record "$RC" "" "$STARTED" "$NOTE" "$([ "$RUNNER" = free ] && echo free)"; exit $RC ;;
    json)
        TMP=$(mktemp -t kun-claude.XXXXXX)
        MAIN=("$@"); run_all
        cat "$TMP"; record "$RC" "$TMP" "$STARTED" "$NOTE" "$([ "$RUNNER" = free ] && echo free)"
        [ "$RUNNER" != free ] && [ "$(limit_check "$RC" "$TMP")" = 75 ] && { echo "kun-claude: plan limit — every headless job parks until the reset (~/.claude/state/claude-park/_plan.json)" >&2; RC=75; }
        rm -f "$TMP"; exit $RC ;;
    *)
        TMP=$(mktemp -t kun-claude.XXXXXX)
        MAIN=("$@"); run_all --output-format json
        # Text-mode contract: print what `claude -p` would have printed — the result text.
        python3 -c "
import json,sys
raw=open(sys.argv[1]).read()
try:
    r=json.loads(raw)
    if isinstance(r,list): r=next((x for x in reversed(r) if x.get('type')=='result'),{})
    sys.stdout.write((r.get('result') or '') + ('\n' if r.get('result') else ''))
except Exception:
    sys.stdout.write(raw)
" "$TMP"
        record "$RC" "$TMP" "$STARTED" "$NOTE" "$([ "$RUNNER" = free ] && echo free)"
        [ "$RUNNER" != free ] && [ "$(limit_check "$RC" "$TMP")" = 75 ] && { echo "kun-claude: plan limit — every headless job parks until the reset (~/.claude/state/claude-park/_plan.json)" >&2; RC=75; }
        rm -f "$TMP"; exit $RC ;;
esac
