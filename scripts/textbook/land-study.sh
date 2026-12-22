#!/usr/bin/env bash
# Land what the textbook-study workflow wrote into a book's lesson folders: validate, commit, publish.
#
#   bash scripts/textbook/land-study.sh <cur>/<grade>/<subject>
#
# Zero tokens. It commits only lesson.md, summary.md, qbank.json, assignments.json, exams.json and approved materials.json of that
# book, plus index.json. When the last lesson lands it assembles the chapter tests and exams first.
# Exit 0 landed or nothing new · 2 usage · 5 upload failed (committed; the next run sends it) · 6 does not validate
set -uo pipefail
CATALOG="${CATALOG:-$HOME/catalog}"; P="${1:-}"
[[ "$P" =~ ^[a-z]+/g[0-9]+/[a-z0-9-]+$ ]] && [ -d "$CATALOG/$P" ] || { echo "usage: land-study.sh <cur>/<grade>/<subject>" >&2; exit 2; }
cd "$CATALOG" || exit 2
[ "$(git branch --show-current)" = main ] || { echo "catalog is not on main"; exit 2; }
ID="${P//\//-}"; ISSUE="${STUDY_ISSUE:-6}"

read -r PACKS LESSONS Q <<<"$(pnpm -s study status "$P" --json | python3 -c "import json,sys;r=json.load(sys.stdin)[0];print(r['packs'],r['lessons'],r['questions'])")"
[ -n "${Q:-}" ] || { echo "$ID: study status gave no answer"; exit 6; }
if [ "$PACKS" = "$LESSONS" ]; then pnpm -s study exams "$P" || { echo "$ID: the exams could not be assembled"; exit 6; }; fi
pnpm -s validate >/dev/null && pnpm -s index >/dev/null || { echo "$ID: the catalog does not validate, nothing committed"; exit 6; }
say="$PACKS of $LESSONS lessons have a checked pack, $Q questions"

what="lesson study packs, $PACKS of $LESSONS"
FILES=(); while IFS= read -r f; do FILES+=("$f"); done < <(git status --porcelain -uall -- "$P" index.json | cut -c4- \
    | grep -E "^index\.json$|^$P/(c[0-9]+/)?(l[0-9]+/)?(lesson\.md|summary\.md|qbank\.json|assignments\.json|exams\.json|materials\.json)$")
case " ${FILES[*]-} " in *qbank.json*) ;; *materials.json*) what="free materials a person approved" ;; esac
if [ "${#FILES[@]}" -gt 0 ]; then
    git add -- "${FILES[@]}" && git commit -q -m "feat($ID): $what

Packs are written from each lesson.md and kept only where a second model that did
not see the key reached the same answer. Links are here only after a person said yes.

Refs databayt/catalog#$ISSUE

Co-Authored-By: Claude <noreply@anthropic.com>" -- "${FILES[@]}" || { echo "$ID: the commit was refused"; exit 6; }
    git pull -q --rebase --autostash origin main && git push -q origin main || { echo "$say; committed, the push failed"; exit 5; }
fi
pnpm -s publish:cdn "$P" --apply | tail -2 || { echo "$say; the upload failed"; exit 5; }
echo "$say; published"
