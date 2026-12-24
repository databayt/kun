#!/usr/bin/env bash
# claude.sh — Hermes hands a task to Claude Code on this Mac, on the lane kun picks.
#
#   scripts/hermes/claude.sh <kun|mkan> [--file <path>]... <<'TASK'
#   <the task, in Abdout's words>
#   TASK
#   scripts/hermes/claude.sh <kun|mkan> "<the task>"          # same, as one argument
#
# Hermes is the ears: a free Nous model listening on Slack. Claude Code is the hands:
# `claude -p` is Claude Code itself on the Max plan, so nothing borrows the login
# (Anthropic bans subscription logins inside third-party agents). The answer goes
# straight into the Slack thread as the kun bot; the free model never reads it.
#
# Hermes runs this from a Slack message (skill: scripts/hermes/skills/kun/SKILL.md).
# It returns at once: the checks run, then the work detaches and posts "on it" and
# the answer to the thread itself. A later task in the same thread resumes the same
# Claude session, so a thread reads like one conversation.
#
# Guards (the free model may be talked into calling this; none of these trust it):
#   - under the gateway, only the Slack users in KUN_BRIDGE_USERS (default Abdout)
#   - one run at a time, KUN_BRIDGE_DAILY (default 15) runs a day, 30 min wall clock
#   - --permission-mode auto, permission prompts refused, never bypass
#   - every run is logged to ~/.hermes/logs/claude-bridge.log
# Without a gateway session (a terminal), it runs in the foreground and prints the answer.
set -uo pipefail

REPO_NAME="${1:-}"
shift || true
RESOLVE="$HOME/kun/.claude/scripts/resolve.mjs"
# `auto` (2026-11-01): kun's resolver picks the repo from the task's own words (balqalam →
# hogwarts, mkan.sd → mkan, …; default kun). A Slack thread then keeps its first repo,
# because its Claude session lives in that repo's project dir and cannot resume elsewhere.
valid_repo() {  # a repo the registry knows and this Mac has
  case "$1" in kun|mkan) return 0 ;; ""|auto) return 1 ;; esac
  [ -d "$HOME/$1/.git" ] && /usr/bin/python3 -c 'import json,os,sys; i=json.load(open(os.path.expanduser("~/.claude/kun-index.json"))); r=i["repos"].get(sys.argv[1]); sys.exit(0 if r and r.get("source")=="registry" else 1)' "$1" 2>/dev/null
}
if [ "$REPO_NAME" != auto ] && ! valid_repo "$REPO_NAME"; then
  echo "usage: claude.sh <auto|kun|mkan|<registry repo>> [--file <path>]... [--dry-run] [\"<task>\"]  (or the task on stdin)"; exit 2
fi

FILES=()
WORDS=()
DRY=""
while [ $# -gt 0 ]; do
  case "$1" in
    --file) [ -n "${2:-}" ] && FILES+=("$2"); shift 2 || shift ;;
    --file=*) FILES+=("${1#--file=}"); shift ;;
    --dry-run) DRY=1; shift ;;
    *) WORDS+=("$1"); shift ;;
  esac
done

STATE="$HOME/.hermes/state/claude-bridge"
LOG="$HOME/.hermes/logs/claude-bridge.log"
LOCK="$STATE/run.lock"
THREADS="$STATE/threads.json"
ALLOWED="${KUN_BRIDGE_USERS:-U0AQ0GLDY04}"
DAILY="${KUN_BRIDGE_DAILY:-15}"
TIMEOUT_S="${KUN_BRIDGE_TIMEOUT:-1800}"
CLAUDE="${KUN_BRIDGE_CLAUDE:-$HOME/.local/bin/claude}"
ENGINE="$HOME/kun/.claude/engine.json"
# The ledger wrapper logs tokens + cost per run (JSON output passes through untouched).
# KUN_LANE is exported per run, once the lane is known (2026-11-15: the lane table, not Opus·high).
if [ -z "${KUN_BRIDGE_CLAUDE:-}" ] && [ -x "$HOME/.claude/bin/kun-claude.sh" ]; then
  export KUN_CLAUDE_REAL="$CLAUDE" KUN_JOB=hermes:bridge
  CLAUDE="$HOME/.claude/bin/kun-claude.sh"
fi
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
mkdir -p "$STATE" "$(dirname "$LOG")"

PLATFORM="${HERMES_SESSION_PLATFORM:-}"
CHAT="${HERMES_SESSION_CHAT_ID:-}"
THREAD="${HERMES_SESSION_THREAD_ID:-}"
[ -z "$THREAD" ] && THREAD="${HERMES_SESSION_MESSAGE_ID:-}"
USER_ID="${HERMES_SESSION_USER_ID:-}"
log() { printf '%s %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*" >>"$LOG"; }

# The thread's stored session: {"sid", "repo", "lane"} (a bare string is the pre-2026-11-01 form).
thread_field() {  # $1 = sid|repo|lane
  [ -n "$THREAD" ] && [ -f "$THREADS" ] || return 0
  KEY="$CHAT:$THREAD" FIELD="$1" /usr/bin/python3 -c 'import json,os,sys
v = json.load(open(sys.argv[1])).get(os.environ["KEY"])
if isinstance(v, str): v = {"sid": v, "repo": ""}
print((v or {}).get(os.environ["FIELD"], ""))' "$THREADS" 2>/dev/null
}
# The lane (2026-11-15): kun's resolver picks it from the task's words; a Slack thread keeps
# its first lane (stored beside the session id). Anything unknown → build.
lane_ok() { case "$1" in script|mechanical|lookup|research|build|judge|crm) return 0 ;; esac; return 1; }
pick_lane() {  # the task text → a lane word
  local sticky l; sticky="$(thread_field lane)"
  if lane_ok "$sticky"; then echo "$sticky"; return; fi
  l="$(node "$RESOLVE" --lane "$1" 2>/dev/null | head -1 | tr -d '[:space:]')"
  lane_ok "$l" && echo "$l" || echo build
}
lane_model() {  # $1 = lane → "<model> <effort>" from engine.json lanes.<lane>; null/fable → build's
  /usr/bin/python3 - "$ENGINE" "$1" <<'PY' 2>/dev/null || echo "sonnet medium"
import json, sys
try: lanes = json.load(open(sys.argv[1])).get("lanes") or {}
except Exception: lanes = {}
def pick(n):
    l = lanes.get(n) if isinstance(lanes.get(n), dict) else {}
    return l.get("model"), l.get("effort")
m, e = pick(sys.argv[2])
if not m or "fable" in str(m).lower(): m, e = pick("build")
print(m or "sonnet", e or "medium")
PY
}
model_name() { case "$1" in opus*) echo "Opus 5.5" ;; sonnet*) echo "Sonnet 5.5" ;; haiku*) echo "Haiku 5.5" ;; *) echo "$1" ;; esac; }
own_chat() {  # is this chat the linked account talking to itself?
  WA_CHAT="$1" /usr/bin/python3 -c 'import json, os, re, sys
me = json.load(open(os.path.expanduser("~/.hermes/whatsapp/session/creds.json"))).get("me") or {}
bare = lambda v: re.split(r"[:@]", v or "")[0]
c = bare(os.environ["WA_CHAT"])
sys.exit(0 if c and c in {bare(me.get("id")), bare(me.get("lid"))} else 1)' 2>/dev/null
}
route() {  # the task text → a repo id
  local sticky; sticky="$(thread_field repo)"
  if [ -n "$sticky" ] && valid_repo "$sticky"; then echo "$sticky"; return; fi
  local r; r="$(node "$RESOLVE" --route "$1" 2>/dev/null)"
  valid_repo "$r" && echo "$r" || echo kun
}
if [ "$REPO_NAME" = auto ] && [ -z "${KUN_BRIDGE_CHILD:-}" ]; then
  PEEK="${WORDS[*]-}"
  if [ -z "$PEEK" ] && [ ! -t 0 ]; then PEEK="$(cat)"; WORDS=("$PEEK"); fi
  REPO_NAME="$(route "$PEEK")"
fi
REPO="$HOME/$REPO_NAME"
[ "$REPO_NAME" = kun ] && OTHER="$HOME/mkan" || OTHER="$HOME/kun"

if [ -n "$DRY" ]; then  # print the run, never make it
  DTASK="${WORDS[*]-}"
  [ -z "$DTASK" ] && [ ! -t 0 ] && DTASK="$(cat)"
  DLANE="${KUN_BRIDGE_LANE:-$(pick_lane "$DTASK")}"
  read -r DM DE <<<"$(lane_model "$DLANE")"
  SID_NOW="$(thread_field sid)"
  echo "route: $REPO_NAME → $REPO (session: ${SID_NOW:-new})"
  echo "lane: $DLANE → model=$DM effort=$DE ($(model_name "$DM"))"
  case "$CLAUDE" in */kun-claude.sh) DFLAGS="(KUN_LANE=$DLANE picks --model $DM --effort $DE)" ;; *) DFLAGS="--model $DM --effort $DE" ;; esac
  echo "cmd: cd $REPO && KUN_JOB=hermes:bridge KUN_LANE=$DLANE $CLAUDE -p $DFLAGS --output-format json --permission-mode auto --permission-prompts none --add-dir $OTHER${SID_NOW:+ --resume $SID_NOW}  (timeout ${TIMEOUT_S}s, prompt on stdin)"
  exit 0
fi

ARGS=("$REPO_NAME")
for f in ${FILES[@]+"${FILES[@]}"}; do ARGS+=(--file "$f"); done

# ── the parent: check, then hand over ──────────────────────────────────────────
if [ -z "${KUN_BRIDGE_CHILD:-}" ]; then
  if [ -n "$PLATFORM" ]; then
    case "$PLATFORM" in
      slack)
        case ",$ALLOWED," in
          *",$USER_ID,"*) ;;
          *) log "REFUSED user=$USER_ID chat=$CHAT"; echo "Only Abdout can start Claude Code from here."; exit 0 ;;
        esac ;;
      whatsapp)  # his own "message yourself" chat, and the Studio only (databayt/kun#605)
        own_chat "$CHAT" || { log "REFUSED whatsapp chat"; echo "Only Abdout's own chat can start work from here."; exit 0; }
        [ "$REPO_NAME" = sajiyah ] || { echo "From WhatsApp I take Studio requests only. Use Slack for the rest."; exit 0; } ;;
      *) echo "The Claude Code bridge answers on Slack, and on WhatsApp for the Studio."; exit 0 ;;
    esac
  fi
  # One run at a time: mkdir is atomic; a lock whose process is gone is stale.
  if ! mkdir "$LOCK" 2>/dev/null; then
    if kill -0 "$(cat "$LOCK/pid" 2>/dev/null)" 2>/dev/null; then
      echo "Claude Code is busy with another task — send this again when that one answers."
      exit 0
    fi
    rm -rf "$LOCK"; mkdir "$LOCK" 2>/dev/null || { echo "Claude Code is busy — try again in a minute."; exit 0; }
  fi
  echo $$ >"$LOCK/pid"
  COUNT_FILE="$STATE/count-$(date +%F)"
  COUNT=$(cat "$COUNT_FILE" 2>/dev/null || echo 0)
  if [ "$COUNT" -ge "$DAILY" ]; then
    rm -rf "$LOCK"
    echo "Claude Code has done $COUNT tasks from Slack today (the cap is $DAILY, to protect the Max plan's limits). Try tomorrow or from a terminal session."
    exit 0
  fi
  TASK_FILE="$(mktemp "$STATE/task.XXXXXX")"
  if [ ${#WORDS[@]} -gt 0 ]; then printf '%s\n' "${WORDS[*]}" >"$TASK_FILE"
  elif [ ! -t 0 ]; then cat >"$TASK_FILE"
  fi
  if [ ! -s "$TASK_FILE" ]; then rm -rf "$LOCK" "$TASK_FILE"; echo "No task given — pass it as text or on stdin."; exit 2; fi
  echo $((COUNT + 1)) >"$COUNT_FILE"
  BLANE="$(pick_lane "$(cat "$TASK_FILE")")"; read -r BM _ <<<"$(lane_model "$BLANE")"
  if [ -z "$PLATFORM" ]; then
    KUN_BRIDGE_CHILD=1 KUN_BRIDGE_TASK="$TASK_FILE" KUN_BRIDGE_LANE="$BLANE" "$0" "${ARGS[@]}"
    exit $?
  fi
  KUN_BRIDGE_CHILD=1 KUN_BRIDGE_TASK="$TASK_FILE" KUN_BRIDGE_LANE="$BLANE" nohup "$0" "${ARGS[@]}" >/dev/null 2>&1 &
  echo $! >"$LOCK/pid"
  echo "Started — Claude Code ($(model_name "$BM"), $BLANE lane) is working in $REPO_NAME; the answer lands in this thread."
  exit 0
fi

# ── the child: do the work ─────────────────────────────────────────────────────
mkdir -p "$LOCK"; echo $$ >"$LOCK/pid"
trap 'rm -rf "$LOCK"; rm -f "${KUN_BRIDGE_TASK:-}"' EXIT
TASK="$(cat "${KUN_BRIDGE_TASK:-/dev/null}")"

TOKEN=""
if [ "$PLATFORM" = slack ]; then
  TOKEN="$(security find-generic-password -s cf-mkan-SLACK_BOT_TOKEN -w 2>/dev/null ||
    sed -n 's/^SLACK_BOT_TOKEN=//p' "$HOME/.hermes/.env" 2>/dev/null | head -1)"
  TOKEN="$(printf '%s' "$TOKEN" | tr -d '\r\n')"
fi

# Post to the thread, split under Slack's limit (a terminal run prints instead).
say() {
  [ -z "$PLATFORM" ] && { printf '%s\n' "$1"; return 0; }
  if [ "$PLATFORM" = whatsapp ]; then
    SAY_TEXT="$1" SAY_CHAT="$CHAT" /usr/bin/python3 -c 'import json, os
print(json.dumps({"chatId": os.environ["SAY_CHAT"], "message": os.environ["SAY_TEXT"]}))' |
      curl -s -m 60 -o /dev/null -w 'whatsapp %{http_code}\n' -H 'Content-Type: application/json' --data-binary @- "http://127.0.0.1:${KUN_BRIDGE_WA_PORT:-3010}/send" >>"$LOG" 2>&1
    return 0
  fi
  SAY_TEXT="$1" SAY_TOKEN="$TOKEN" SAY_CHAT="$CHAT" SAY_THREAD="$THREAD" /usr/bin/python3 - >>"$LOG" 2>&1 <<'PY'
import json, os, urllib.request
text, token = os.environ["SAY_TEXT"], os.environ["SAY_TOKEN"]
chunks, buf = [], ""
for line in text.splitlines(keepends=True):
    while len(line) > 3500:
        chunks.append(buf + line[:3500]); buf, line = "", line[3500:]
    if len(buf) + len(line) > 3500:
        chunks.append(buf); buf = ""
    buf += line
if buf.strip(): chunks.append(buf)
for c in chunks or ["(empty answer)"]:
    body = {"channel": os.environ["SAY_CHAT"], "text": c, "unfurl_links": False}
    if os.environ.get("SAY_THREAD"): body["thread_ts"] = os.environ["SAY_THREAD"]
    req = urllib.request.Request("https://slack.com/api/chat.postMessage", data=json.dumps(body).encode(),
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json; charset=utf-8"})
    r = json.load(urllib.request.urlopen(req, timeout=20))
    if not r.get("ok"): print("slack post failed:", r.get("error"))
PY
}

LANE="${KUN_BRIDGE_LANE:-$(pick_lane "$TASK")}"
read -r M EFFORT <<<"$(lane_model "$LANE")"
export KUN_LANE="$LANE"
# A thread that already has a Claude session continues it.
SESSION="$(thread_field sid)"
SESSION_REPO="$(thread_field repo)"
# a session lives in its repo's project dir — resuming it from another repo fails, so
# resume only when the transcript is really there (covers pre-2026-11-01 entries too)
[ -n "$SESSION_REPO" ] && [ "$SESSION_REPO" != "$REPO_NAME" ] && SESSION=""
if [ -n "$SESSION" ]; then
  SLUG="$(cd "$REPO" 2>/dev/null && pwd -P | sed 's#[/.]#-#g')"
  [ -f "$HOME/.claude/projects/$SLUG/$SESSION.jsonl" ] || SESSION=""
fi

ATTACH=""
for f in ${FILES[@]+"${FILES[@]}"}; do
  [ -f "$f" ] && ATTACH="$ATTACH
- $f"
done

# The Studio makes things in its own loop, judged and recorded. A session that writes one itself goes round it.
DOOR=""
[ "$REPO_NAME" = sajiyah ] && DOOR="
If the task asks to make something (a story, a line, a tip, a character, a picture, a film, a magazine), do not write it yourself and use no writing skill. Follow this repo's \`intent\` skill to the letter: \`pnpm loop ask\` with his words, then start it with --door ${PLATFORM:-terminal}, then \`pnpm loop wait\`, and answer with the text it gives. If it asks a question, answer with that question and stop."

PROMPT="This task comes from Abdout on ${PLATFORM:-a terminal}, relayed by Hermes (the kun chat gateway). You are running headless: nobody can answer a question mid-run, and anything that would need a permission prompt is refused — choose the safe path and say what you could not do.
Skip the session-start rituals (bridge.md, issue queue, report list) unless the task needs them.
Do the task completely, following this repo's CLAUDE.md (commit straight to main with pathspecs; never force-push; never touch production data unless the task says so).
Your final message is posted to him as is: lead with the outcome in one or two plain sentences, then at most 12 short lines of detail, links as plain URLs, no tables, no headings.$DOOR
${ATTACH:+
Files Abdout attached (read them):$ATTACH
}
The task:
$TASK"

say ":hourglass_flowing_sand: Claude Code ($(model_name "$M"), $LANE lane) is on it in \`$REPO_NAME\`${SESSION:+, continuing this thread}."
log "START repo=$REPO_NAME lane=$LANE model=$M user=$USER_ID chat=$CHAT thread=$THREAD resume=${SESSION:-no} task=$(printf '%s' "$TASK" | tr '\n' ' ' | cut -c1-160)"

OUT="$(mktemp "$STATE/out.XXXXXX")"
START=$(date +%s)
cd "$REPO" || { say "⚠️ No repo at $REPO."; exit 1; }
# Through kun-claude.sh, KUN_LANE picks the model + effort itself, so the ledger records the
# lane by name; naming --model there would record it as `caller`. Direct claude needs the flags.
case "$CLAUDE" in
  */kun-claude.sh) MODEL_ARGS=() ;;
  *) MODEL_ARGS=(--model "$M" --effort "$EFFORT") ;;
esac
printf '%s' "$PROMPT" | /usr/bin/perl -e 'alarm shift; exec @ARGV' "$TIMEOUT_S" \
  "$CLAUDE" -p ${MODEL_ARGS[@]+"${MODEL_ARGS[@]}"} --output-format json \
  --permission-mode auto --permission-prompts none \
  --add-dir "$OTHER" ${SESSION:+--resume "$SESSION"} >"$OUT" 2>>"$LOG"
CODE=$?
SECS=$(( $(date +%s) - START ))

READ="$(/usr/bin/python3 - "$OUT" <<'PY'
import json, sys
raw = open(sys.argv[1]).read().strip()
try:
    d = json.loads(raw.splitlines()[-1])
except Exception:
    print("ERR\t\t" + (raw[-600:] or "no output")); sys.exit()
status = "ERR" if d.get("is_error") else "OK"
print(f"{status}\t{d.get('session_id','')}\t{d.get('result') or d.get('subtype') or ''}")
PY
)"
STATUS="${READ%%$'\t'*}"; REST="${READ#*$'\t'}"
SID="${REST%%$'\t'*}"; ANSWER="${REST#*$'\t'}"
rm -f "$OUT"

if [ -n "$SID" ] && [ -n "$THREAD" ]; then
  KEY="$CHAT:$THREAD" SID="$SID" REPO_ID="$REPO_NAME" LANE_ID="$LANE" /usr/bin/python3 - "$THREADS" <<'PY'
import json, os, sys
p = sys.argv[1]
try: m = json.load(open(p))
except Exception: m = {}
m[os.environ["KEY"]] = {"sid": os.environ["SID"], "repo": os.environ["REPO_ID"], "lane": os.environ["LANE_ID"]}
json.dump(dict(list(m.items())[-200:]), open(p, "w"))
PY
fi

if [ "$CODE" -eq 142 ] || [ "$CODE" -eq 14 ]; then
  say "⚠️ Claude Code ran out of time ($((TIMEOUT_S / 60)) min) and was stopped. Ask again with a smaller task, or continue in a terminal session."
elif [ "$STATUS" = "OK" ]; then
  say "$ANSWER"
else
  say "⚠️ Claude Code stopped with an error after ${SECS}s: $(printf '%s' "$ANSWER" | cut -c1-500)"
fi
log "END repo=$REPO_NAME lane=$LANE status=$STATUS code=$CODE secs=$SECS session=$SID"
exit 0
