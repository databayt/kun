#!/usr/bin/env bash
# The textbook loop: every night, move the next curriculum textbook one step closer to a
# verified Markdown twin, and publish it the moment it passes the twin gate.
#
#   bash scripts/textbook/loop.sh --tick [--force] [--pages N] [--grade G] [--subject S]   one step (what launchd calls)
#   bash scripts/textbook/loop.sh --next          print the subject the next tick would work on
#   bash scripts/textbook/loop.sh --weekly        run the Sunday presets-proposal step now
#   bash scripts/textbook/loop.sh --study [ID]    the lesson-pack step now (a book in textbook.study.books)
#   bash scripts/textbook/loop.sh --install       arm launchd com.databayt.textbook-loop (daily 01:30)
#   bash scripts/textbook/loop.sh --uninstall
#   bash scripts/textbook/loop.sh --status        armed? the grade's twin table, the last log lines
#   bash scripts/textbook/loop.sh --pause         kill switch on  (touch ~/catalog/.work/.textbook-off)
#   bash scripts/textbook/loop.sh --resume        kill switch off
#   bash scripts/textbook/loop.sh --blocked       books the loop has set aside, and why
#   bash scripts/textbook/loop.sh --unblock ID    try a book again (it also unblocks when its twin changes)
#
# Policy lives in .claude/engine.json → textbook.loop (curriculum, grade order, priority,
# pages per tick, window, model, tracking issue). A tick:
#   1. senses — `pnpm twins <cur> --grade <g> --json --cdn` in the catalog (0 tokens)
#   2. picks  — a book already in progress in .work, else the first unverified book in
#               priority order; when every subject in the grade passes the twin gate, the next grade
#   3. stages — catalog/<cur>/<g>/<s> → catalog/.work/<cur>/<g>/<s> (clones: cp -c)
#   4. works  — `claude -p` runs the textbook workflow, capped at pages_per_tick NEW pages; a book
#               whose pages are all on disk is verified + adjudicated + persisted in the same call
#   5. lands  — scripts/textbook/land.sh: publish when the twin gate passes (0 tokens)
#   6. tells  — one comment on the tracking issue: the subject, pages done, agreement, published?
# Sundays it also distils the contracts' observed cases into presets proposals (textbook-contract.py
# --promote), so what one book taught the adjudicator reaches the next book's contract.
set -u
export PATH="$PATH:/sbin:/usr/sbin"   # launchd starts without them, and md5 lives in /sbin
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
CATALOG="${CATALOG:-$HOME/catalog}"
SCRIPTS="$HOME/.claude/skills/textbook/scripts"
LOG_DIR="$HOME/.claude/logs"
LOCK="$HOME/.claude/.textbook-loop.lock"
KILL="$CATALOG/.work/.textbook-off"
STATE="$CATALOG/.work/.textbook-loop"
export CATALOG
ledger() { python3 "$REPO/scripts/textbook/ledger.py" "$@"; }
STALL_LIMIT=3   # clean runs in a row that changed nothing before a book is set aside
PLIST_LABEL="com.databayt.textbook-loop"
PLIST_PATH="$HOME/Library/LaunchAgents/$PLIST_LABEL.plist"
mkdir -p "$LOG_DIR" "$STATE"
LOG_FILE="$LOG_DIR/textbook-loop-$(date +%F).log"
log() { echo "[$(date '+%H:%M:%S')] $*" | tee -a "$LOG_FILE"; }
KUN_CLAUDE="$HOME/.claude/bin/kun-claude.sh"; [ -x "$KUN_CLAUDE" ] || KUN_CLAUDE=claude
. "$HOME/.claude/scripts/lib/runs.sh" 2>/dev/null || . "$REPO/.claude/scripts/lib/runs.sh" 2>/dev/null || runs_record() { :; }

MODE="${1:---tick}"; shift || true
UNBLOCK=""; [ "$MODE" = "--unblock" ] && UNBLOCK="${1:-}"
STUDY_ID=""; [ "$MODE" = "--study" ] && case "${1:-}" in ""|--*) ;; *) STUDY_ID="$1" ;; esac
FORCE=0; PAGES_OVERRIDE=""; SUBJECT_OVERRIDE=""; GRADE_OVERRIDE=""
while [ $# -gt 0 ]; do
    case "$1" in
        --force) FORCE=1 ;;
        --pages) PAGES_OVERRIDE="$2"; shift ;;
        --subject) SUBJECT_OVERRIDE="$2"; shift ;;
        --grade) GRADE_OVERRIDE="$2"; shift ;;
    esac
    shift
done

ENGINE="${TEXTBOOK_ENGINE:-$REPO/.claude/engine.json}"
# engine.json → textbook.loop, one value per call
cfg() { python3 -c "import json,sys;c=json.load(open('$ENGINE'))['textbook']['loop'];v=c$1;print(' '.join(v) if isinstance(v,list) else v)"; }
CUR="$(cfg "['curriculum']")"
GRADES="${GRADE_OVERRIDE:-$(cfg "['grades']")}"
# Books a person put first: engine.json textbook.loop.first, then the app's own list (one id a line).
FIRST="$(cfg ".get('first',[])") $(grep -E '^[a-z0-9-]+$' "$STATE/first" 2>/dev/null | tr '\n' ' ')"
PAGES_PER_TICK="${PAGES_OVERRIDE:-$(cfg "['pages_per_tick']")}"
SAMPLE="$(cfg "['sample_pages']")"
MODEL="$(cfg "['model']")"; AUDIT_MODEL="$(cfg "['audit_model']")"; ADJ_MODEL="$(cfg "['adjudicate_model']")"
WIN_START="$(cfg "['window'][0]")"; WIN_END="$(cfg "['window'][1]")"
COVERAGE="$(cfg ".get('coverage','sample')")"
TICKS="$(cfg ".get('ticks',['01:30'])")"   # launchd start times inside the window, e.g. 01:30 04:30"
ISSUE_REPO="$(cfg "['issue']['repo']")"; ISSUE_TITLE="$(cfg "['issue']['title']")"

# ── pick ──────────────────────────────────────────────────────────────────────
# Prints "<grade> <subject> <reason>" or nothing when every configured grade is done. The books a person
# put first are looked for in their own grades before any grade's normal order.
pick() {
    local g id fg=""
    if [ -z "$SUBJECT_OVERRIDE$GRADE_OVERRIDE" ]; then
        for g in $GRADES; do for id in $FIRST; do
            case "$id" in "$CUR-$g-"*) fg="$fg $g"; break ;; esac
        done; done
        pick_in first $fg && return
    fi
    pick_in all $GRADES
}
pick_in() {  # pick_in first|all <grade>… — 0 when it printed a book
    local only="$1" g; shift
    for g in "$@"; do
        ( cd "$CATALOG" && pnpm -s twins "$CUR" --grade "$g" --json --cdn >/dev/null 2>&1 ) || true
        local f="$CATALOG/.work/twins/$CUR-$g.json"
        [ -f "$f" ] || continue
        local p
        p=$(SUBJ="$SUBJECT_OVERRIDE" FIRST="$FIRST" ONLY_FIRST="$only" LEDGER="$REPO/scripts/textbook/ledger.py" python3 - "$f" "$ENGINE" "$CATALOG/.work/$CUR/$g" <<'PY'
import json, os, subprocess, sys
twins = json.load(open(sys.argv[1]))["twins"]
loop = json.load(open(sys.argv[2]))["textbook"]["loop"]
work = sys.argv[3]
only = os.environ.get("SUBJ") or ""
# A book set aside in the ledger is skipped, so one bad book cannot hold the whole line (geography did,
# every night from 2026-10-25 to 2026-12-22). Naming it with --subject works on it anyway.
def blocked(t):
    if only:
        return False
    twin = os.path.join(work, t["subject"], "textbook.md")
    return subprocess.run([sys.executable, os.environ["LEDGER"], "blocked", t["id"], twin],
                          stdout=subprocess.DEVNULL).returncode == 0
# engine.json textbook.loop.first: books a person put ahead of the order below, until they land in full.
for t in twins if not only else []:
    if t["id"] in os.environ["FIRST"].split() and t["pdf"]["locked"] and not blocked(t) \
            and "blocked by" not in (t.get("twinReason") or "") and not (t["twinGate"] and t.get("coverage") == "full"):
        why = f"reverify ({t.get('coverage') or 'sample'} → full, {t['pages']} pages)" if t["twinGate"] else f"first ({t['pages']} pages)"
        print(t["grade"], t["subject"], why)
        sys.exit(0)
if os.environ["ONLY_FIRST"] == "first":
    sys.exit(0)
# A twin of a book whose structure gate fails can never land (catalog gate order book → structure →
# twin) — transcribing it only spends tokens. Fix the structure first.
open_ = [t for t in twins if not t["twinGate"] and t["pdf"]["locked"]
         and "blocked by" not in (t.get("twinReason") or "")
         and (not only or t["subject"] == only) and not blocked(t)]
# Re-verify: a twin that passes on the old sampled grade is re-witnessed page by page once the
# grade's unfinished books are done (loop.coverage "full"); it leaves the queue when it lands full.
if not open_ and loop.get("coverage") == "full":
    open_ = [t for t in twins if t["twinGate"] and t.get("coverage") != "full"
             and (not only or t["subject"] == only) and not blocked(t)]
    for t in open_:
        print(t["grade"], t["subject"], f"reverify ({t.get('coverage') or 'sample'} → full, {t['pages']} pages)")
        sys.exit(0)
if not open_:
    sys.exit(0)
def on_disk(s):
    d = os.path.join(work, s, "pages-md")
    return len([f for f in os.listdir(d) if f[:1].isdigit() and f.endswith(".md")]) if os.path.isdir(d) else 0
# 1. a book already in progress — finish what was started before opening another
started = sorted(((on_disk(t["subject"]), t) for t in open_ if on_disk(t["subject"])), key=lambda x: -x[0])
if started:
    n, t = started[0]
    print(t["grade"], t["subject"], f"in-progress {n}/{t['pages']}")
    sys.exit(0)
# 2. priority: extraction kinds in engine order (worst text first), then fewer pages first
rank = {k: i for i, k in enumerate(loop["priority"])}
open_.sort(key=lambda t: (rank.get(t["extraction"], len(rank)), t["pages"] or 9999, t["subject"]))
t = open_[0]
print(t["grade"], t["subject"], f"next ({t['extraction']}, {t['pages']} pages)")
PY
)
        [ -n "$p" ] && { echo "$p"; return 0; }
    done
    return 1
}

# ── study ─────────────────────────────────────────────────────────────────────
# The lesson pack of a book whose text is fully checked: cut the lessons, write and check a few batches,
# land them. Only books named in engine.json textbook.study.books, so a new subject starts on a person's word.
study_next() {  # prints "<id> <cur/grade/subject> <next stage>" or nothing
    ( cd "$CATALOG" && pnpm -s books "$CUR" --json 2>/dev/null ) | WANT="$STUDY_ID" python3 -c "
import json,os,sys
s=json.load(open('$ENGINE'))['textbook'].get('study',{}); want=os.environ['WANT']
try: books={b['id']:b for b in json.load(sys.stdin)['books']}
except Exception: sys.exit(0)
for i in s.get('books',[]):
    b=books.get(i)
    if not b or (want and i!=want) or not b['stages']['verify']: continue
    st,f=b['stages'],b.get('facts',{})
    # Links are searched once every lesson has its pack; found ones wait for a person, not for the loop.
    todo=f.get('lessons',0)-f.get('materials',0)-f.get('materialsWaiting',0)
    step='lessons' if not st['lessons'] else 'study' if not st['study'] else 'materials' if todo>0 else None
    if step: print(i,b['path'],step); break"
}
materials() {  # materials <id> <path>: search free links; nothing is published before a person approves
    local rc=0 n; n=$(python3 -c "import json;print(json.load(open('$ENGINE'))['textbook']['study'].get('materials_batches',3))")
    seen() { find "$CATALOG/.work/materials/$2" -name pending.json 2>/dev/null | wc -l | tr -d " "; }; local before; before=$(seen "$@")
    log "▶ $1 — free materials (up to $n batches)"
    ( cd "$REPO" && CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=0 KUN_JOB=textbook:materials "$KUN_CLAUDE" -p "Run the textbook-materials workflow now: Workflow({ name: \"textbook-materials\", args: { book: \"$2\", maxBatches: $n } }). This is the nightly textbook loop. Wait for the workflow's completion notification, then reply with ONE line: the result's wanted/pending/empty/missing fields. Do not commit, upload, approve or publish." \
        --model "$MODEL" --dangerously-skip-permissions --max-turns 40 ) >> "$LOG_FILE" 2>&1 || rc=$?
    log "◀ $1: materials, claude exit $rc"
    # A run that finds nothing would take every night's turn: a person looks before it is tried again.
    # One the usage limit cut short (exit not 0) is simply tried again.
    [ "$rc" != 0 ] || [ "$(seen "$@")" -gt "$before" ] || { rc="$rc, nothing found"; ledger block "$1-study" "$CATALOG/$2/textbook.md" "the search for free materials found nothing"; }
    runs_record textbook "$([ "$rc" = 0 ] && echo ok || echo fail)" "$1 materials"
    report "**$1** · $(date +%F) · searched free materials for the next lessons (exit $rc); they wait in the Kun app, R&D → Curriculum → Waiting"
}
study() {  # study <id> <path> <stage>
    [ "$3" = materials ] && { materials "$1" "$2"; return; }
    local id="$1" path="$2" cut rc=0 n=0
    if [ "$3" = lessons ] && ! cut=$(cd "$CATALOG" && pnpm -s lessons "$path" --apply 2>&1); then
        ledger block "$id-study" "$CATALOG/$path/textbook.md" "lessons cannot be cut: $(printf '%s' "$cut" | grep '✗' | head -1)"
        log "◀ $id: lessons not cut"; runs_record textbook fail "$id lessons not cut"
        report "**$id** · $(date +%F) · lessons not cut, a person has to look: $(printf '%s' "$cut" | grep -c '✗') lessons could not be placed"
        return
    fi
    n=$(python3 -c "import json;print(json.load(open('$ENGINE'))['textbook']['study']['max_batches'])")
    landed() { git -C "$CATALOG" log -1 --format=%H -- "$path"; }; local before; before=$(landed)
    log "▶ $id — lesson pack (up to $n batches)"
    ( cd "$REPO" && CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=0 KUN_JOB=textbook:study "$KUN_CLAUDE" -p "Run the textbook-study workflow now: Workflow({ name: \"textbook-study\", args: { book: \"$path\", maxBatches: $n } }). This is the nightly textbook loop. Wait for the workflow's completion notification, then reply with ONE line: the result's wanted/settled/questions/refused/failed fields. Do not commit, upload or publish — the loop script does that." \
        --model "$MODEL" --dangerously-skip-permissions --max-turns 40 ) >> "$LOG_FILE" 2>&1 || rc=$?
    local out land; out=$(bash "$REPO/scripts/textbook/land-study.sh" "$path" 2>&1); land=$?
    printf '%s\n' "$out" >> "$LOG_FILE"; out=$(printf '%s\n' "$out" | tail -1)
    log "◀ $id: claude exit $rc — $out"
    if [ "$rc" = 0 ] && [ "$land" = 0 ] && [ "$(landed)" = "$before" ]; then
        ledger block "$id-study" "$CATALOG/$path/textbook.md" "a lesson pack run added nothing: $out"; out="$out; nothing new, set aside until a person looks"
        runs_record textbook fail "$id $out"
    elif [ "$rc" = 0 ] && [ "$land" = 0 ]; then runs_record textbook ok "$id $out"; else runs_record textbook fail "$id claude exit $rc: $out"; fi
    report "**$id** · $(date +%F) · lesson pack
- $out (claude exit $rc)"
}

# ── stage ─────────────────────────────────────────────────────────────────────
stage() {  # stage <grade> <subject> — the inputs only; a book in progress keeps its pages-md
    local C="$CATALOG/$CUR/$1/$2" W="$CATALOG/.work/$CUR/$1/$2"
    mkdir -p "$W"
    [ -f "$C/textbook.pdf" ] || ( cd "$CATALOG" && pnpm -s assets pull "$CUR/$1/$2" >/dev/null )
    for f in textbook.pdf structure.json; do [ -f "$W/$f" ] || cp -c "$C/$f" "$W/$f"; done
    if [ ! -d "$W/pages" ] && [ -d "$C/pages" ]; then cp -Rc "$C/pages" "$W/pages"; fi
    # A re-verify starts from the landed twin, not from a fresh transcription.
    if [ ! -d "$W/pages-md" ] && [ -d "$C/pages-md" ]; then cp -Rc "$C/pages-md" "$W/pages-md"; fi
}

# ── report ────────────────────────────────────────────────────────────────────
report() {  # report <markdown body> — one comment on the tracking issue (created on first use)
    local n
    n=$(gh issue list --repo "$ISSUE_REPO" --state open --search "\"$ISSUE_TITLE\" in:title" --json number -q '.[0].number' 2>/dev/null)
    if [ -z "$n" ]; then
        n=$(gh issue create --repo "$ISSUE_REPO" --title "$ISSUE_TITLE" \
            --body "Tracking issue for kun's textbook loop (\`scripts/textbook/loop.sh\`, launchd \`$PLIST_LABEL\`). One comment per tick. Policy: kun \`.claude/engine.json → textbook.loop\`. Kill switch: \`bash scripts/textbook/loop.sh --pause\`. <!-- kun-loop -->" 2>/dev/null | grep -o '[0-9]*$')
    fi
    [ -n "$n" ] && gh issue comment "$n" --repo "$ISSUE_REPO" --body "$1" >/dev/null 2>&1 && log "reported on $ISSUE_REPO#$n"
}

# ── land ──────────────────────────────────────────────────────────────────────
# open_pages <work dir> — how many pages of the staged twin are still disputed
open_pages() { sed -n 's/^unsettled: *//p' "$1/textbook.md" 2>/dev/null | head -1; }

# land_book <grade> <subject> — sets LANDED (what to say) and LAND_RC. Only a twin that fails its own
# gate blocks the book; an upload or a dirty catalog is not the book's fault and is tried again.
land_book() {
    local out reason
    out=$(bash "$REPO/scripts/textbook/land.sh" "$CUR" "$1" "$2" 2>&1); LAND_RC=$?
    printf '%s\n' "$out" >> "$LOG_FILE"
    reason=$(printf '%s\n' "$out" | tail -1 | sed 's/^\[land [^]]*\] //')
    case $LAND_RC in
        0) LANDED="yes — published"; ledger unblock "$CUR-$1-$2" ;;
        4) LANDED="no — $reason"
           ledger block "$CUR-$1-$2" "$CATALOG/.work/$CUR/$1/$2/textbook.md" "$reason" ;;
        7) LANDED="yes — $reason" ;;
        *) LANDED="no — $reason" ;;
    esac
}

# progress <work dir> — a token that changes whenever any page, second read or verdict does
progress() {
    find "$1/pages-md" "$1/pages-md-audit" "$1/pages-md-verify" -type f -name '[0-9]*' -exec stat -f '%N %m %z' {} + 2>/dev/null | sort | md5 -q
}

# ── weekly: contracts teach the presets ───────────────────────────────────────
weekly() {
    local week; week="$(date +%G-W%V)"
    [ "$(cat "$STATE/weekly" 2>/dev/null)" = "$week" ] && return
    # Not on a forced tick: one book started from the Kun app held the lock through this step on a Wednesday.
    [ "$(date +%u)" = 7 ] || [ "$MODE" = "--weekly" ] || return
    # Outside .claude/: a headless session may not write there (protected config path) — the
    # first Sunday run, 2026-10-11, did all the work and could not save it.
    local cand="$STATE/promote-candidates-$week.json" prop="$STATE/promote-proposals-$week.md"
    # Links die: the ones that are gone leave the lessons before a student finds them.
    local gone b; gone=$(cd "$CATALOG" && pnpm -s materials recheck --apply 2>&1); log "weekly links: $(printf '%s\n' "$gone" | tail -1)"
    while IFS= read -r b; do [ -n "$b" ] && bash "$REPO/scripts/textbook/land-study.sh" "$b" >> "$LOG_FILE" 2>&1
    done < <(git -C "$CATALOG" status --porcelain -- '*/materials.json' | cut -c4- | cut -d/ -f1-3 | sort -u)
    log "▶ weekly promote"
    python3 "$SCRIPTS/textbook-contract.py" --promote "$CATALOG" --presets "$SCRIPTS/presets.json" --out "$cand" >> "$LOG_FILE" 2>&1
    # The same cases as last time would get the same proposals: from W43 to W51 an opus run every Sunday
    # answered one unchanged file.
    local sum; sum=$(md5 -q "$cand" 2>/dev/null)
    if [ -n "$sum" ] && [ "$sum" = "$(cat "$STATE/weekly-seen" 2>/dev/null)" ]; then
        log "weekly: no new observed cases since the last proposals"; echo "$week" > "$STATE/weekly"; return
    fi
    KUN_JOB=textbook:presets "$KUN_CLAUDE" -p "You maintain kun's textbook transcription presets. Read $cand (observed cases from every catalog book's contract that no preset clause cites yet, grouped by book with its subject kinds) and $SCRIPTS/presets.json, and the generic clauses every contract already carries in $SCRIPTS/textbook-contract.py — never propose a rule the template already states. Write $prop in Markdown: a table of proposed NEW clauses (id, kind, rule <= 60 words, evidence book:page refs from >= 2 DIFFERENT books) — a case seen in one book stays per-book and is not proposed; then 'Contested across books' (books disagree — needs a decision) and 'Contradictions inside one contract'. Do not edit presets.json. Reply DONE." \
        --model opus --allowedTools Read Write Glob --add-dir "$SCRIPTS" --add-dir "$STATE" --max-turns 30 >> "$LOG_FILE" 2>&1
    echo "$week" > "$STATE/weekly"
    if [ -s "$prop" ]; then
        echo "$sum" > "$STATE/weekly-seen"
        report "**Weekly presets proposals ($week)** — adopt a clause into \`skills/textbook/scripts/presets.json\` only after a \`textbook bench\` run shows no drop.

$(head -c 60000 "$prop")"
    else
        log "weekly: no proposals file written"
    fi
}

# ── tick ──────────────────────────────────────────────────────────────────────
tick() {
    [ -f "$KILL" ] && { log "paused (kill switch $KILL)"; return 0; }
    local hour; hour=$((10#$(date +%H)))
    if [ "$FORCE" = 0 ] && ! { [ "$hour" -ge "$WIN_START" ] && [ "$hour" -lt "$WIN_END" ]; }; then
        log "outside the window ${WIN_START}:00–${WIN_END}:00 — use --force"; return 0
    fi
    if ! mkdir "$LOCK" 2>/dev/null; then log "another tick holds $LOCK"; return 0; fi
    trap 'rmdir "$LOCK" 2>/dev/null' EXIT

    # A checked book gets its lesson pack before another book opens; naming a subject skips this.
    if [ "$MODE" = "--study" ] || [ -z "$SUBJECT_OVERRIDE" ]; then
        local sn; sn="$(study_next)"
        if [ -n "$sn" ] && ! ledger blocked "${sn%% *}-study" "$CATALOG/$(echo "$sn" | cut -d' ' -f2)/textbook.md" >/dev/null; then
            # shellcheck disable=SC2086
            study $sn; weekly; return 0
        fi
        [ "$MODE" = "--study" ] && { log "no lesson pack to write${STUDY_ID:+ for $STUDY_ID}"; return 0; }
    fi

    local pk; pk="$(pick)"
    if [ -z "$pk" ]; then log "nothing to do — every subject in [$GRADES] passes the twin gate"; weekly; return 0; fi
    read -r G S REASON <<<"$pk"
    log "▶ $CUR-$G-$S — $REASON (cap $PAGES_PER_TICK new pages, model $MODEL)"
    stage "$G" "$S"
    local W="$CATALOG/.work/$CUR/$G/$S"
    local before; before=$(find "$W/pages-md" -maxdepth 1 -name '[0-9]*.md' 2>/dev/null | wc -l | tr -d ' ')
    local seed=$(( $(date +%j) % 89 + 11 ))

    # A book that is complete and already graded only needs landing. Re-running the workflow on it
    # re-stitches textbook.md without its grade and re-adjudicates pages (2026-10-12, literary-studies).
    # A re-verify is the exception until its twin claims full coverage: landing the old sampled twin
    # again would pass the gate and pick the same book every night.
    local fresh=1 mode=full
    case "$REASON" in reverify*) grep -q '^coverage: *"\{0,1\}full' "$W/textbook.md" 2>/dev/null || fresh=0 ;; esac
    if [ "$fresh" = 1 ] && bash "$REPO/scripts/textbook/land.sh" "$CUR" "$G" "$S" --dry-run >/dev/null 2>&1 \
        && grep -q '^agreement: *[0-9]' "$W/textbook.md" 2>/dev/null; then
        # Open pages first: sort them again (0 tokens, the scripts may know better by now), and when some are really
        # open, look closer at those pages only. Landing the same twin again would fail the same gate, which is
        # what "Try the book again" in the Kun app did until 2026-12-30.
        python3 "$SCRIPTS/textbook-settle.py" "$W" >> "$LOG_FILE" 2>&1 || true
        [ "$(open_pages "$W")" -gt 0 ] 2>/dev/null && mode=settle
    fi
    if [ "$mode" = full ] && [ "$fresh" = 1 ] && bash "$REPO/scripts/textbook/land.sh" "$CUR" "$G" "$S" --dry-run >/dev/null 2>&1 \
        && grep -q '^agreement: *[0-9]' "$W/textbook.md" 2>/dev/null; then
        local agr0; agr0=$(sed -n 's/^agreement: *//p' "$W/textbook.md" | head -1)
        land_book "$G" "$S"
        log "◀ $CUR-$G-$S: complete + graded, land only — agreement $agr0, landed: $LANDED"
        if [ "$LAND_RC" = 0 ]; then runs_record textbook ok "$CUR-$G-$S landed"
        else runs_record textbook fail "$CUR-$G-$S not landed: $LANDED"; fi
        report "**$CUR-$G-$S** · $(date +%F) · complete + graded — land only (0 tokens)
- agreement: $agr0 · landed: $LANDED
- URLs: https://cdn.databayt.org/catalog/$CUR/$G/$S/textbook.pdf · …/textbook.md"
        weekly
        return 0
    fi

    local token; token=$(progress "$W")
    # The prompt names the workflow explicitly: that is the multi-agent opt-in for a headless run.
    # claude -p stops background work 10 min after its last turn, killing a verify mid-phase
    # (2026-10-12) — the ceiling is lifted so the workflow runs to its own end.
    ( cd "$REPO" && CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=0 KUN_JOB=textbook:tick "$KUN_CLAUDE" -p "Run the textbook workflow now: Workflow({ name: \"textbook\", args: { book: \"$W\", mode: \"$mode\", maxPages: $PAGES_PER_TICK, sample: $SAMPLE, coverage: \"$COVERAGE\", seed: $seed, model: \"$MODEL\", auditModel: \"$AUDIT_MODEL\", adjudicateModel: \"$ADJ_MODEL\", date: \"$(date +%F)\" } }). This is the nightly textbook loop. Wait for the workflow's completion notification, then reply with ONE line: the result's partial/transcribed/pages/agreement fields (settle mode: looked/open). Do not land, upload, commit or publish — the loop script does that." \
        --model "$MODEL" --dangerously-skip-permissions --max-turns 40 ) >> "$LOG_FILE" 2>&1
    local rc=$?
    local after; after=$(find "$W/pages-md" -maxdepth 1 -name '[0-9]*.md' 2>/dev/null | wc -l | tr -d ' ')
    [ "$mode" = settle ] && REASON="open pages looked at again"
    log "◀ claude exit $rc — pages on disk $before → $after"

    local agr="—"; LANDED="not yet"; LAND_RC=""
    if [ -f "$W/pages-md-verify/run.json" ] && { [ "$W/pages-md-verify/run.json" -nt "$LOCK" ] || { [ "$mode" = settle ] && [ "$rc" = 0 ]; }; }; then
        agr=$(python3 -c "import json;print(json.load(open('$W/pages-md-verify/run.json')).get('agreement'))")
        # Pages left open by a first check get their closer look on the next run. Landing now would fail the gate and
        # set the book aside before that look (arabic-grammar and arabic-literature, 2026-12-31).
        if [ "$mode" = full ] && [ "$rc" = 0 ] && [ "$agr" != None ] && [ "$(open_pages "$W")" -gt 0 ] 2>/dev/null; then
            LANDED="not yet — the next run looks closer at $(open_pages "$W") open page(s)"
        else land_book "$G" "$S"; fi
    fi
    log "◀ $CUR-$G-$S: pages $after, agreement $agr, landed: $LANDED"
    # Run ledger: a dead claude run, a run that changed nothing on disk, or a twin that could not land
    # is a fail runs.sh surfaces. Checking pages adds none, so the page count alone is not the measure.
    local now; now=$(progress "$W")
    if [ "$rc" -ne 0 ] || [ "$now" = "$token" ] || { [ -n "$LAND_RC" ] && [ "$LAND_RC" != 0 ]; }; then
        runs_record textbook fail "$CUR-$G-$S claude exit $rc, pages ${before}→$after, landed: $LANDED"
    else
        runs_record textbook ok "$CUR-$G-$S pages ${before}→$after, landed: $LANDED"
    fi
    # A claude that died (usage window, network) says nothing about the book, so only clean runs count.
    if [ "$rc" = 0 ] && [ "$LAND_RC" != 0 ] && ledger stall "$CUR-$G-$S" "$now" "$STALL_LIMIT"; then
        ledger block "$CUR-$G-$S" "$W/textbook.md" "$STALL_LIMIT runs in a row changed nothing"
        LANDED="$LANDED; set aside, $STALL_LIMIT runs in a row changed nothing"
        log "⛔ $CUR-$G-$S set aside"
    fi
    report "**$CUR-$G-$S** · $(date +%F) · $REASON
- pages on disk: $before → $after (cap $PAGES_PER_TICK/tick, model $MODEL, claude exit $rc)
- agreement: $agr · landed: $LANDED
- URLs: https://cdn.databayt.org/catalog/$CUR/$G/$S/textbook.pdf · …/textbook.md"
    weekly
}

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
		<string>$REPO/scripts/textbook/loop.sh</string>
		<string>--tick</string>
	</array>
	<key>WorkingDirectory</key>
	<string>$REPO</string>
	<key>StartCalendarInterval</key>
	<array>
$(for t in $TICKS; do printf '\t\t<dict>\n\t\t\t<key>Hour</key>\n\t\t\t<integer>%d</integer>\n\t\t\t<key>Minute</key>\n\t\t\t<integer>%d</integer>\n\t\t</dict>\n' "$((10#${t%%:*}))" "$((10#${t##*:}))"; done)
	</array>
	<key>EnvironmentVariables</key>
	<dict>
		<key>PATH</key>
		<string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$HOME/.local/bin</string>
		<key>DISABLE_AUTOUPDATER</key>
		<string>1</string>
	</dict>
	<key>StandardOutPath</key>
	<string>$LOG_DIR/textbook-loop-launchd.out</string>
	<key>StandardErrorPath</key>
	<string>$LOG_DIR/textbook-loop-launchd.err</string>
</dict>
</plist>
PLIST
}

case "$MODE" in
    --tick) tick ;;
    --study) FORCE=1; tick ;;
    --next) pick || true ;;
    --weekly) FORCE=1; rm -f "$STATE/weekly"; weekly ;;
    --install)
        mkdir -p "$HOME/Library/LaunchAgents"
        render_plist > "$PLIST_PATH"
        launchctl bootout "gui/$(id -u)/$PLIST_LABEL" 2>/dev/null || true
        launchctl bootstrap "gui/$(id -u)" "$PLIST_PATH" 2>/dev/null || launchctl load "$PLIST_PATH"
        echo "armed: $PLIST_LABEL daily at $TICKS (plist: $PLIST_PATH)"
        ;;
    --uninstall)
        launchctl bootout "gui/$(id -u)/$PLIST_LABEL" 2>/dev/null || true
        rm -f "$PLIST_PATH"; echo "disarmed: $PLIST_LABEL"
        ;;
    --pause) touch "$KILL"; echo "paused ($KILL)" ;;
    --resume) rm -f "$KILL"; echo "resumed" ;;
    --blocked) ledger list ;;
    --unblock) [ -n "$UNBLOCK" ] || { echo "usage: loop.sh --unblock <id>" >&2; exit 1; }; ledger unblock "$UNBLOCK"; ledger unblock "$UNBLOCK-study"; echo "unblocked $UNBLOCK" ;;
    --status)
        if launchctl print "gui/$(id -u)/$PLIST_LABEL" >/dev/null 2>&1; then echo "armed ($PLIST_LABEL, daily $TICKS)"; else echo "not armed"; fi
        [ -f "$KILL" ] && echo "⛔ paused ($KILL)"
        for g in $GRADES; do ( cd "$CATALOG" && pnpm -s twins "$CUR" --grade "$g" | tail -4 | head -1 ); done
        echo "next: $(pick)"
        ledger list | sed 's/^/set aside: /'
        tail -5 "$LOG_FILE" 2>/dev/null
        ;;
    *) echo "Unknown flag: $MODE (use --tick|--next|--study|--weekly|--install|--uninstall|--status|--pause|--resume|--blocked|--unblock)" >&2; exit 1 ;;
esac
