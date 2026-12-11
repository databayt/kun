#!/usr/bin/env bash
# The weekly queue refill (kun#360): keep each brand's scheduled posts above
# the three-week floor by readying waiting drafts for review.
#
# Supply is not the problem — 89 Balqalam editorial drafts already wait in
# review as copy (content/social/queue/balqalam/). What they lack is a short
# feed caption and slides, so nobody approves them and the stock silently runs
# out (11 posts, last one 7 Jan, found 2026-12-11). This reads the stock and,
# only when a brand is under the floor, runs one headless Claude session on the
# marketing.queue.refill formula for exactly the gap. Review only: a person
# approves in the Kun app, and approval fans the post out to every platform.
#
#   bash scripts/refill-queue.sh --run [--dry]   one pass (Sunday 06:00 from launchd)
#   bash scripts/refill-queue.sh --install | --uninstall | --status
#
# Env: REFILL_COUNT (force a pass of N, ignoring the floor), REFILL_BRANDS (default "balqalam"; mkan joins once broker consent for
# Facebook/Instagram is confirmed), REFILL_MAX (default 6 posts per brand per run).

set -u
MODE="${1:---run}"
DRY=""; [ "${2:-}" = "--dry" ] && DRY=1
REPO="$(cd "$(dirname "$0")/.." && pwd)"
LOG_DIR="$HOME/.claude/logs"
LOG_FILE="$LOG_DIR/queue-refill-$(date +%F).log"
PLIST_LABEL="com.databayt.social-refill"
PLIST_PATH="$HOME/Library/LaunchAgents/$PLIST_LABEL.plist"
BRANDS="${REFILL_BRANDS:-balqalam}"
MAX="${REFILL_MAX:-6}"
API="https://kun.databayt.org/api/machine/social/stock"
KUN_CLAUDE="$HOME/.claude/bin/kun-claude.sh"; [ -x "$KUN_CLAUDE" ] || KUN_CLAUDE=claude

mkdir -p "$LOG_DIR"
log() { printf '[%s] %s\n' "$(date +%T)" "$*" | tee -a "$LOG_FILE"; }

render_plist() {
    cat <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key>
	<string>$PLIST_LABEL</string>
	<key>ProgramArguments</key>
	<array>
		<string>/bin/bash</string>
		<string>$HOME/.claude/bin/job-run.sh</string>
		<string>social-refill</string>
		<string>--</string>
		<string>/bin/bash</string>
		<string>$REPO/scripts/refill-queue.sh</string>
		<string>--run</string>
	</array>
	<key>WorkingDirectory</key>
	<string>$REPO</string>
	<key>StartCalendarInterval</key>
	<dict>
		<key>Weekday</key>
		<integer>0</integer>
		<key>Hour</key>
		<integer>6</integer>
		<key>Minute</key>
		<integer>0</integer>
	</dict>
	<key>EnvironmentVariables</key>
	<dict>
		<key>PATH</key>
		<string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$HOME/.local/bin</string>
		<key>DISABLE_AUTOUPDATER</key>
		<string>1</string>
	</dict>
	<key>StandardOutPath</key>
	<string>$LOG_DIR/queue-refill-launchd.out</string>
	<key>StandardErrorPath</key>
	<string>$LOG_DIR/queue-refill-launchd.err</string>
</dict>
</plist>
PLIST
}

case "$MODE" in
    --install)
        mkdir -p "$HOME/Library/LaunchAgents"
        render_plist > "$PLIST_PATH"
        launchctl bootout "gui/$(id -u)/$PLIST_LABEL" 2>/dev/null || true
        launchctl bootstrap "gui/$(id -u)" "$PLIST_PATH"
        echo "armed: $PLIST_LABEL Sundays 06:00 ($BRANDS, max $MAX each)"; exit 0 ;;
    --uninstall)
        launchctl bootout "gui/$(id -u)/$PLIST_LABEL" 2>/dev/null || true
        rm -f "$PLIST_PATH"; echo "disarmed: $PLIST_LABEL"; exit 0 ;;
    --status)
        launchctl print "gui/$(id -u)/$PLIST_LABEL" >/dev/null 2>&1 \
            && echo "armed ($PLIST_LABEL, Sundays 06:00)" \
            || echo "NOT armed — run: bash scripts/refill-queue.sh --install"
        tail -n 5 "$LOG_FILE" 2>/dev/null || echo "(no refill logged today)"; exit 0 ;;
esac

cd "$REPO" || exit 0
FAILED=""
TOKEN="$(security find-generic-password -s org.databayt.kun.machine -a abdout/KUN_MACHINE_TOKEN -w 2>/dev/null | tr -d '\n')"
[ -n "$TOKEN" ] || { log "no machine token in the Keychain — cannot read the stock"; exit 1; }

for brand in $BRANDS; do
    stock="$(curl -sf -H "Authorization: Bearer $TOKEN" "$API?brand=$brand")" || {
        log "$brand: stock read failed"; continue; }
    read -r gap weeks copyOnly withMedia <<<"$(printf '%s' "$stock" | node -e '
        let d=""; process.stdin.on("data",c=>d+=c).on("end",()=>{
          const b=JSON.parse(d).brands[0]; console.log(b.gap, b.weeksLeft, b.waitingCopyOnly, b.waitingWithMedia); });')"
    log "$brand: ${weeks} weeks scheduled, gap $gap, $copyOnly copy-only drafts waiting"
    # REFILL_COUNT forces a pass of that size whatever the floor says (a manual test run).
    [ -n "${REFILL_COUNT:-}" ] && gap="$REFILL_COUNT"
    [ "${gap:-0}" -gt 0 ] || { log "$brand: at or above the floor — nothing to do"; continue; }
    [ "${copyOnly:-0}" -gt 0 ] || { log "$brand: under the floor and NO waiting drafts — a person must write more"; continue; }
    count=$(( gap < MAX ? gap : MAX ))
    count=$(( count < copyOnly ? count : copyOnly ))
    if [ -n "$DRY" ]; then log "$brand: --dry — would ready $count draft(s)"; continue; fi

    work="$(node scripts/social-drafts.mjs waiting --brand "$brand" --limit "$count" 2>>"$LOG_FILE")" || {
        log "$brand: could not list waiting drafts"; FAILED=1; continue; }
    before="${withMedia:-0}"
    prompt="Follow departments/marketing/formulas/marketing.queue.refill.md for brand $brand with count $count, today $(date +%F).
Ready exactly these drafts, in this order (id, sequence, brief): $work
Read each draft's current text from content/social/queue/$brand/<NNN>-*.md (NNN from the sequence).
kun's dev server must answer on http://localhost:3000 for render-carousel.mjs: if it does not, start 'pnpm dev' in the background in $REPO, wait for Ready, and stop it when you finish.
Never approve, schedule or publish. End with the deliverable: drafts readied (id, sequence, slides), skipped and why, stock before and after."
    log "$brand: readying $count draft(s) with Claude"
    # The slides render on kun's dev server. Start it once if nothing holds :3000,
    # and stop only the one this run started.
    if [ -z "${DEV_PID:-}" ] && ! curl -s -o /dev/null --max-time 5 http://localhost:3000/en; then
        (pnpm dev >> "$LOG_DIR/queue-refill-dev.log" 2>&1 &) ; sleep 2
        DEV_PID="$(/usr/sbin/lsof -ti tcp:3000 -sTCP:LISTEN 2>/dev/null | head -1)"
        for _ in $(seq 1 60); do curl -s -o /dev/null --max-time 5 http://localhost:3000/en && break; sleep 3; done
        DEV_PID="$(/usr/sbin/lsof -ti tcp:3000 -sTCP:LISTEN 2>/dev/null | head -1)"
        log "started kun dev on :3000 (pid ${DEV_PID:-?})"
        DEV_STARTED=1
    fi
    KUN_JOB=social:refill "$KUN_CLAUDE" -p "$prompt" \
        --allowedTools "Bash(node scripts/social-drafts.mjs*)" "Bash(node scripts/render-carousel.mjs*)" \
            "Bash(aws s3 cp*)" "Bash(sips *)" "Bash(curl *)" "Bash(pnpm dev*)" "Bash(lsof *)" \
            "Read" "Write" "Edit" "Glob" "Grep" \
        --max-turns 120 >> "$LOG_FILE" 2>&1 \
        || log "$brand: the Claude run exited non-zero (see log)"
    # The proof is in the queue, not the exit code: readied drafts carry media.
    after="$(curl -sf -H "Authorization: Bearer $TOKEN" "$API?brand=$brand" | node -e '
        let d=""; process.stdin.on("data",c=>d+=c).on("end",()=>console.log(JSON.parse(d).brands[0].waitingWithMedia));')"
    if [ "${after:-0}" -gt "$before" ]; then
        log "$brand: readied $(( after - before )) of $count (drafts with media $before → $after)"
    else
        log "$brand: FAILED — no draft gained media ($before → ${after:-?})"; FAILED=1
    fi
done
# The decks the session wrote are the source of the slides on the CDN: keep
# them in the repo. Only new carousel JSON, by explicit path, on main.
NEW_DECKS="$(git ls-files --others --exclude-standard -- 'content/carousels/*/q*.json')"
if [ -n "$NEW_DECKS" ] && [ -z "${DRY:-}" ] && [ "$(git branch --show-current)" = "main" ]; then
    # shellcheck disable=SC2086
    git add -- $NEW_DECKS && git commit -q -m "chore(social): decks readied by the weekly refill

Refs #360" -- $NEW_DECKS >> "$LOG_FILE" 2>&1 \
      && git pull -q --rebase --autostash origin main >> "$LOG_FILE" 2>&1 \
      && git push -q origin main >> "$LOG_FILE" 2>&1 \
      && log "committed $(echo "$NEW_DECKS" | wc -l | tr -d ' ') deck(s)" \
      || log "could not commit the new decks (left in the tree)"
fi
if [ -n "${DEV_STARTED:-}" ] && [ -n "${DEV_PID:-}" ]; then
    kill "$DEV_PID" 2>/dev/null; log "stopped kun dev"
fi
log "refill end"
[ -z "$FAILED" ] || exit 1
