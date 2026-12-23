#!/usr/bin/env bash
# Land a finished textbook twin from the catalog's staging area into the catalog,
# and publish it when the twin gate passes. Zero tokens: copy, lock, gate, publish.
#
#   bash scripts/textbook/land.sh <curriculum> <grade> <subject>            land + publish + commit
#   bash scripts/textbook/land.sh <curriculum> <grade> <subject> --dry-run  check only, change nothing
#
# Reads   ~/catalog/.work/<cur>/<grade>/<subject>/{pages-md/,textbook.md,pages-md-verify/run.json}
# Writes  ~/catalog/<cur>/<grade>/<subject>/{pages-md/,textbook.md} + index.json, then the CDN.
#
# The publish rule (engine.json → textbook.loop.publish_rule): the new twin must pass the
# catalog's twin gate — vision extraction, agreement ≥ the B floor, ≥ 12 sampled pages, every
# page transcribed, sourceMd5 present. It does NOT compare with the live twin's agreement: two
# random 12-page samples of the SAME chemistry twin scored 0.946 and 0.893 (2026-10-09), so
# "new ≥ live" would be a coin flip. A twin that fails the gate is reverted, never published.
#
# Exit 0 landed (or would land) · 2 usage · 3 not ready · 4 this twin fails its gate (reverted)
#      5 upload failed (reverted; the next run tries again) · 6 the catalog is dirty or does not validate
#      7 published, but the commit did not reach GitHub
set -uo pipefail
export PATH="$PATH:/sbin:/usr/sbin"   # launchd starts without them, and md5 lives in /sbin
CATALOG="${CATALOG:-$HOME/catalog}"
CUR="${1:-}"; GRADE="${2:-}"; SUBJ="${3:-}"; DRY=0
[ "${4:-}" = "--dry-run" ] && DRY=1
if [ -z "$CUR" ] || [ -z "$GRADE" ] || [ -z "$SUBJ" ]; then
    echo "usage: land.sh <curriculum> <grade> <subject> [--dry-run]" >&2; exit 2
fi
W="$CATALOG/.work/$CUR/$GRADE/$SUBJ"
C="$CATALOG/$CUR/$GRADE/$SUBJ"
ID="$CUR-$GRADE-$SUBJ"
ISSUE="${TEXTBOOK_ISSUE:-2}"   # databayt/catalog "textbook loop: sd twins"; a commit must name an open issue
say() { echo "[land $ID] $*"; }

# ── ready? ────────────────────────────────────────────────────────────────────
[ -d "$C" ] || { say "no catalog dir $C"; exit 2; }
[ -f "$W/pages-md-verify/run.json" ] || { say "not persisted yet (no run.json) — finish the textbook run first"; exit 3; }
[ -f "$W/textbook.md" ] || { say "no assembled textbook.md in staging"; exit 3; }
PAGES=$(python3 -c "import json;print(json.load(open('$C/structure.json'))['verification']['pages'])")
HAVE=$(find "$W/pages-md" -maxdepth 1 -name '[0-9]*.md' -size +0 | wc -l | tr -d ' ')
[ "$HAVE" = "$PAGES" ] || { say "$HAVE of $PAGES pages transcribed — not complete"; exit 3; }
PARTIAL=$(python3 -c "import json;print(json.load(open('$W/pages-md-verify/run.json')).get('partial',False))")
[ "$PARTIAL" = "False" ] || { say "last run was partial"; exit 3; }
SRC=$(sed -n 's/^sourceMd5: *"\{0,1\}\([a-f0-9]*\)"\{0,1\}$/\1/p' "$W/textbook.md" | head -1)
PDF=$(md5 -q "$C/textbook.pdf" 2>/dev/null || true)
[ -n "$PDF" ] && [ "$SRC" != "$PDF" ] && { say "staged twin was made from a different PDF ($SRC vs $PDF)"; exit 3; }
AGR=$(sed -n 's/^agreement: *//p' "$W/textbook.md" | head -1)
say "ready: $HAVE pages, agreement $AGR"
if [ "$DRY" = 1 ]; then say "dry run — nothing changed"; exit 0; fi

cd "$CATALOG" || exit 2
[ "$(git branch --show-current)" = "main" ] || { say "catalog is not on main"; exit 2; }
# A revert restores these paths from git, so another session's unsaved work must not be in them.
if [ -n "$(git status --porcelain -- "$CUR/$GRADE/$SUBJ" index.json assets.lock.json)" ]; then
    say "the book's folder, index.json or the lockfile has uncommitted changes — not touching them"; exit 6
fi

# ── land ──────────────────────────────────────────────────────────────────────
mkdir -p "$C/pages-md"
# A book landing for the first time (sd g1–g11) has no locked renders: the reader serves its figures
# from pages/<N>.webp, so the staged renders land with it — lock pins them, assets push uploads them.
# A book that already has a full pages/ keeps it: shipped renders are locked binaries, never replaced here.
NEW_PAGES=0
HAVE_C=$(find "$C/pages" -maxdepth 1 -name '[0-9]*.webp' 2>/dev/null | wc -l | tr -d ' ')
if [ "$HAVE_C" != "$PAGES" ]; then
    HAVE_W=$(find "$W/pages" -maxdepth 1 -name '[0-9]*.webp' 2>/dev/null | wc -l | tr -d ' ')
    [ "$HAVE_W" = "$PAGES" ] || { say "renders: catalog $HAVE_C, staging $HAVE_W, book $PAGES — cannot land figures"; exit 3; }
    mkdir -p "$C/pages" && rsync -a --include='[0-9]*.webp' --exclude='*' "$W/pages/" "$C/pages/"; NEW_PAGES=1
    say "renders: landing $HAVE_W new pages/*.webp"
fi
# The book's folder was clean when we started, so every untracked text file in it is a copy this run
# made (the originals are in staging). A first twin has no tracked textbook.md: checkout alone leaves it.
revert() {
    git checkout -q -- "$CUR/$GRADE/$SUBJ" index.json assets.lock.json
    git ls-files -z --others --exclude-standard -- "$C/pages-md" "$C/textbook.md" | xargs -0 rm -f
    [ "$NEW_PAGES" = 1 ] && find "$C/pages" -maxdepth 1 -name '[0-9]*.webp' -delete
    return 0
}
rsync -a --delete --include='[0-9]*.md' --include='_CONTRACT.md' --exclude='*' "$W/pages-md/" "$C/pages-md/"
cp "$W/textbook.md" "$C/textbook.md"
pnpm -s assets lock >/dev/null && pnpm -s validate >/dev/null && pnpm -s index >/dev/null || {
    say "validate/index failed — reverting"; revert; exit 6; }

GATE=$(pnpm -s twins "$CUR" --grade "$GRADE" --json | python3 -c "
import json,sys;d=json.load(sys.stdin)
t=[x for x in d['twins'] if x['id']=='$ID'][0]
print('pass' if t['twinGate'] else 'fail: '+t['twinReason'])") || true
if [ "$GATE" != "pass" ]; then
    say "twin gate ${GATE:-gave no verdict} — reverting, nothing published"
    revert
    [ -n "$GATE" ] || exit 6   # the sensor failed, not the twin
    exit 4
fi
say "twin gate passes"

# lesson.md files are cuts of this text. A book that has them gets a fresh cut. If the new headings
# cannot be placed the text still lands: the old cut stays, catalog CI says so, a person looks.
if [ -n "$(find "$C" -path '*/c[0-9]*/l[0-9]*/lesson.md' -print -quit 2>/dev/null)" ]; then
    if CUT=$(pnpm -s lessons "$CUR/$GRADE/$SUBJ" --apply); then say "$(printf '%s' "$CUT" | tail -1)"
    else say "lessons NOT re-cut: $(printf '%s' "$CUT" | grep '✗' | head -1)"; fi
fi

# ── publish + commit ──────────────────────────────────────────────────────────
# Pre-catalog keys are never overwritten here (no --overwrite): the loop only replaces what
# the catalog itself published. A failed upload is reverted: a twin left landed but unpublished
# passes the gate, so the loop would never pick it again.
if [ "$NEW_PAGES" = 1 ]; then
    pnpm -s assets push "$CUR/$GRADE/$SUBJ" --apply | tail -2 || { say "render upload failed — reverting"; revert; exit 5; }
fi
pnpm -s publish:cdn "$CUR" --apply | tail -2 || { say "publish failed — reverting"; revert; exit 5; }
git add -- "$C/pages-md" "$C/textbook.md"
if git diff --quiet HEAD -- "$CUR/$GRADE/$SUBJ" index.json assets.lock.json; then
    say "published; the catalog already holds this exact twin, nothing to commit"; exit 0
fi
git commit -q -m "feat($ID): vision twin, agreement $AGR (textbook loop)

Transcribed by vision, verified by an independent second read and adjudicated
against the scan; landed and published by kun scripts/textbook/land.sh
because the twin gate passes.

Refs #$ISSUE

Co-Authored-By: Claude <noreply@anthropic.com>" -- "$CUR/$GRADE/$SUBJ" index.json assets.lock.json \
    || { say "published, but the commit was refused"; exit 7; }
git pull -q --rebase origin main && git push -q origin main || { say "published and committed; the push failed"; exit 7; }
say "landed + published: $(git log --oneline -1)"
