#!/usr/bin/env bash
# The textbook loop against a throwaway catalog: real loop.sh, land.sh and ledger.py; fake pnpm, gh and
# claude; a temp HOME. Nothing here reaches the CDN, GitHub or the real catalog.
#
#   bash scripts/textbook/loop.test.sh            every group, three at a time
#   bash scripts/textbook/loop.test.sh <group>    one of: gate again upload blame reverify stall study
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
if [ $# = 0 ]; then printf '%s\n' gate again upload blame reverify stall study | xargs -P 3 -n 1 bash "$0"; exit; fi
T="$(mktemp -d -t textbook-loop)"
trap 'rm -rf "$T"' EXIT
export HOME="$T/home" CATALOG="$T/catalog" PATH="$T/bin:$PATH" FAKE="$T/fake"
export GIT_CONFIG_GLOBAL="$T/gitconfig" GIT_CONFIG_NOSYSTEM=1
export RUNS_STATE_DIR="$T/runs" RUNS_LEDGER="$T/runs.jsonl" RUNS_LOCK_DIR="$T/locks"
mkdir -p "$HOME/.claude" "$T/bin" "$FAKE" "$T/runs" "$T/locks"
git config --file "$GIT_CONFIG_GLOBAL" user.name test
git config --file "$GIT_CONFIG_GLOBAL" user.email test@example.com
git config --file "$GIT_CONFIG_GLOBAL" init.defaultBranch main

# The real policy, with the "first" list and the grade order under the test's control.
engine() { python3 -c "import json,sys;d=json.load(open('$HERE/../../.claude/engine.json'));d['textbook']['loop']['first']=sys.argv[1:];d['textbook']['loop']['grades']=['g12','g11'];json.dump({'textbook':d['textbook']},open('$T/engine.json','w'))" "$@"; }
export TEXTBOOK_ENGINE="$T/engine.json"; engine

pass=0; fail=0; OUT=""
ok() { if eval "$2"; then pass=$((pass + 1)); OUT="$OUT  ✓ $1"$'\n'; else fail=$((fail + 1)); OUT="$OUT  ✗ $1   [$2]"$'\n'; fi; }
title() { OUT="$OUT$1"$'\n'; }

# ── fakes ─────────────────────────────────────────────────────────────────────
cat > "$T/bin/pnpm" <<'SH'
#!/usr/bin/env bash
[ "$1" = "-s" ] && shift
echo "$*" >> "$FAKE/pnpm.log"
case "$1" in
    twins) python3 "$FAKE/twins.py" "$CATALOG" "$2" "$4" ;;
    validate) [ ! -f "$FAKE/validate-fails" ] ;;
    index) echo "{\"n\": \"$(cat "$CATALOG"/sd/*/*/textbook.md 2>/dev/null | md5 -q)\"}" > "$CATALOG/index.json" ;;
    lessons) [ ! -f "$FAKE/lessons-fail" ] || { echo "✗ c1/l1 has no heading"; exit 1; }
             tail -1 "$CATALOG/$2/textbook.md" > "$CATALOG/$2/c1/l1/lesson.md"; echo "1/1 lessons placed" ;;
    books) cat "$FAKE/books.json" 2>/dev/null || echo '{"books":[]}' ;;
    study) case "$2" in status) cat "$FAKE/study.json" ;; exams) echo made > "$CATALOG/$3/exams.json" ;; esac ;;
    publish:cdn) echo uploading; [ ! -f "$FAKE/publish-fails" ] ;;
esac
SH
cat > "$FAKE/twins.py" <<'PY'
import json, pathlib, re, sys
root, cur, grade = pathlib.Path(sys.argv[1]), sys.argv[2], sys.argv[3]
twins = []
for d in sorted((root / cur / grade).glob('*')):
    md = d / 'textbook.md'
    fm = dict(re.findall(r'^(\w+): *"?([^"\n]*)"?$', md.read_text(), re.M)) if md.exists() else {}
    bad = fm.get('coverage') == 'full' and fm.get('unsettled') != '0'
    twins.append({'id': f'{cur}-{grade}-{d.name}', 'grade': grade, 'subject': d.name, 'pages': 2,
                  'pdf': {'locked': True}, 'extraction': fm.get('extraction', 'ocr'), 'coverage': fm.get('coverage', ''),
                  'twinGate': fm.get('extraction') == 'vision' and not bad,
                  'twinReason': f"twin: coverage full but {fm.get('unsettled')} pages unsettled" if bad else 'twin: not vision'})
out = json.dumps({'twins': twins})
(root / '.work' / 'twins').mkdir(parents=True, exist_ok=True)
(root / '.work' / 'twins' / f'{cur}-{grade}.json').write_text(out)
print(out)
PY
cat > "$T/bin/gh" <<'SH'
#!/usr/bin/env bash
case "$2" in list) echo 2 ;; comment) printf '%s\n' "$*" >> "$FAKE/comments" ;; esac
SH
cat > "$T/bin/claude" <<'SH'
#!/usr/bin/env bash
echo "run $*" >> "$FAKE/claude.log"
[ ! -f "$FAKE/claude-does" ] || bash "$FAKE/claude-does"
SH
chmod +x "$T/bin/"*

# ── a catalog with one grade ──────────────────────────────────────────────────
twin() {  # twin <dir> <unsettled> [coverage line]
    printf -- '---\nsourceMd5: "%s"\nextraction: "vision"\nagreement: 0.98\n%s\nunsettled: %s\n---\ntext\n' \
        "$(md5 -q "$CATALOG/sd/g12/$(basename "$1")/textbook.pdf")" "${3-coverage: \"full\"}" "$2" > "$1/textbook.md"
}
new_catalog() {
    rm -rf "$CATALOG" "$T/remote.git" "$FAKE"/{comments,claude.log,claude-does,pnpm.log,publish-fails,validate-fails,lessons-fail} "$T/runs"/* "$HOME/.claude/logs"
    git init -q --bare "$T/remote.git"; git init -q "$CATALOG"
    for s in alpha beta; do
        mkdir -p "$CATALOG/sd/g12/$s/pages"
        echo "$s" > "$CATALOG/sd/g12/$s/textbook.pdf"
        echo '{"verification": {"pages": 2}}' > "$CATALOG/sd/g12/$s/structure.json"
        touch "$CATALOG/sd/g12/$s/pages/"{1,2}.webp
    done
    printf '*.pdf\n*.webp\n.work/\n' > "$CATALOG/.gitignore"
    echo '{}' > "$CATALOG/index.json"; echo '{}' > "$CATALOG/assets.lock.json"
    git -C "$CATALOG" add -A; git -C "$CATALOG" commit -qm init
    git -C "$CATALOG" remote add origin "$T/remote.git"; git -C "$CATALOG" push -qu origin main
    # The weekly step has its own model call: mark this week as done, or a test run on a Sunday starts it.
    mkdir -p "$CATALOG/.work/.textbook-loop"; date +%G-W%V > "$CATALOG/.work/.textbook-loop/weekly"
}
staged() {  # staged <subject> <unsettled> — complete, persisted, waiting to land
    local w="$CATALOG/.work/sd/g12/$1"
    mkdir -p "$w/pages-md" "$w/pages-md-verify"; echo one > "$w/pages-md/1.md"; echo two > "$w/pages-md/2.md"
    echo '{"agreement": 0.98}' > "$w/pages-md-verify/run.json"; twin "$w" "$2"
}
loop() { bash "$HERE/loop.sh" "$@" 2>&1; }
status() { python3 -c "import json;print(json.load(open('$T/runs/textbook.json')).get('status'))" 2>/dev/null; }
clean() { [ -z "$(git -C "$CATALOG" status --porcelain)" ]; }

gate() {
title "a twin that fails its gate"
new_catalog; staged alpha 10; loop --tick --force >/dev/null
ok "the comment says it was not published" 'grep -q "landed: no — twin gate fail" "$FAKE/comments" && ! grep -q "yes — published" "$FAKE/comments"'
ok "nothing was uploaded" '! grep -q publish:cdn "$FAKE/pnpm.log"'
ok "a first twin leaves nothing behind" 'clean && [ ! -f "$CATALOG/sd/g12/alpha/textbook.md" ]'
ok "the run is recorded as failed" '[ "$(status)" = fail ]'
ok "the book is set aside with its reason" 'loop --blocked | grep -q "sd-g12-alpha.*10 pages unsettled"'
ok "the next pick is another book" 'loop --next | grep -q "^g12 beta "'
ok "naming the book still works on it" 'loop --next --subject alpha | grep -q "^g12 alpha "'
twin "$CATALOG/.work/sd/g12/alpha" 0
ok "a changed twin unblocks itself" 'loop --next | grep -q "^g12 alpha "'

title "a twin that passes"
new_catalog; staged alpha 0
loop --tick --force >/dev/null
ok "the comment says published" 'tail -4 "$FAKE/comments" | grep -q "landed: yes — published"'
ok "a first textbook.md is committed and pushed" 'clean && git -C "$T/remote.git" ls-tree -r --name-only main | grep -q "g12/alpha/textbook.md"'
ok "the commit names the tracking issue" 'git -C "$CATALOG" log -1 --format=%b | grep -q "Refs #2"'
ok "the run is recorded as ok" '[ "$(status)" = ok ]'
ok "no claude run was spent" '[ ! -f "$FAKE/claude.log" ]'

}

again() {
title "open pages are looked at again, not landed again"
new_catalog; staged alpha 10; loop --tick --force >/dev/null
ok "the first run asked for settle mode" 'grep -q "mode: \"settle\"" "$FAKE/claude.log" && [ "$(grep -c "^run " "$FAKE/claude.log")" = 1 ]'
new_catalog; staged alpha 2; echo 'sed -i "" "s/^unsettled: .*/unsettled: 0/" "$CATALOG/.work/sd/g12/alpha/textbook.md"' > "$FAKE/claude-does"
loop --tick --force >/dev/null
ok "a book whose pages are settled is published in the same run" 'grep -q "open pages looked at again" "$FAKE/comments" && grep -q "landed: yes" "$FAKE/comments"'
new_catalog; staged alpha 2; echo 'exit 1' > "$FAKE/claude-does"; loop --tick --force >/dev/null
ok "a run that died blames nobody and lands nothing" '[ -z "$(loop --blocked)" ] && ! grep -q publish:cdn "$FAKE/pnpm.log"'
new_catalog; staged alpha 1; mv "$CATALOG/.work/sd/g12/alpha" "$FAKE/checked"
echo 'sleep 1; cp -R "$FAKE/checked/." "$CATALOG/.work/sd/g12/alpha/"; touch "$CATALOG/.work/sd/g12/alpha/pages-md-verify/run.json"' > "$FAKE/claude-does"
loop --tick --force --subject alpha >/dev/null
ok "a first check that leaves a page open does not set the book aside" '[ -z "$(loop --blocked)" ] && [ "$(status)" = ok ] && grep -q "looks closer at 1 open page" "$FAKE/comments"'
rm "$FAKE/claude-does"; loop --tick --force >/dev/null
ok "the next run picks it and looks closer" 'tail -1 "$FAKE/claude.log" | grep -q "alpha.*mode: \"settle\""'
ok "a page still open after that look sets it aside" 'loop --blocked | grep -q sd-g12-alpha'
}

upload() {
title "a book that has lessons"
for f in 0 1; do
    new_catalog; mkdir -p "$CATALOG/sd/g12/alpha/c1/l1"; echo old > "$CATALOG/sd/g12/alpha/c1/l1/lesson.md"
    git -C "$CATALOG" add -A; git -C "$CATALOG" commit -qm lessons; staged alpha 0
    [ $f = 1 ] && touch "$FAKE/lessons-fail"; loop --tick --force >/dev/null
    want=$([ $f = 0 ] && echo text || echo old)
    ok "$([ $f = 0 ] && echo 'they are cut again and committed' || echo 'a cut that fails keeps the old lessons and still lands')" \
        'clean && [ "$(git -C "$CATALOG" show HEAD:sd/g12/alpha/c1/l1/lesson.md)" = "$want" ] && grep -q "landed: yes" "$FAKE/comments"'
done

title "an upload that fails"
new_catalog; staged alpha 0; touch "$FAKE/publish-fails"; loop --tick --force >/dev/null
ok "it is reported and recorded as failed" 'grep -q "landed: no — publish failed" "$FAKE/comments" && [ "$(status)" = fail ]'
ok "the catalog is back as it was" 'clean && [ ! -f "$CATALOG/sd/g12/alpha/textbook.md" ]'
ok "the book is tried again, not set aside" 'loop --next | grep -q "^g12 alpha "'

}

blame() {
title "trouble that is not the book's fault"
new_catalog; staged alpha 0; touch "$FAKE/validate-fails"; loop --tick --force >/dev/null
ok "a catalog that does not validate blocks nobody" '[ -z "$(loop --blocked)" ] && clean'
rm "$FAKE/validate-fails"; echo mine > "$CATALOG/sd/g12/alpha/notes.txt"; loop --tick --force >/dev/null
ok "another session's unsaved file survives" '[ "$(cat "$CATALOG/sd/g12/alpha/notes.txt")" = mine ] && [ -z "$(loop --blocked)" ]'

}

reverify() {
title "a landed twin that still needs full coverage"
new_catalog
for s in alpha beta; do staged $s 0; twin "$CATALOG/.work/sd/g12/$s" 0 'coverage: "sample"'; cp "$CATALOG/.work/sd/g12/$s/textbook.md" "$CATALOG/sd/g12/$s/"; done
git -C "$CATALOG" add -A; git -C "$CATALOG" commit -qm landed
ok "it is picked as a re-verify" 'loop --next | grep -q "^g12 alpha reverify"'
loop --tick --force >/dev/null
ok "the workflow runs instead of landing the old twin again" '[ -f "$FAKE/claude.log" ] && ! grep -q publish:cdn "$FAKE/pnpm.log"'

title "a book put first"
new_catalog; engine sd-g12-beta
ok "it goes ahead of the order" 'loop --next | grep -q "^g12 beta first"'
staged beta 0; twin "$CATALOG/sd/g12/beta" 0 'coverage: "sample"'
ok "a sampled twin is still not done" 'loop --next | grep -q "^g12 beta reverify"'
twin "$CATALOG/sd/g12/beta" 0
ok "a full twin gives its place back" 'loop --next | grep -q "^g12 alpha "'
engine; mkdir -p "$CATALOG/.work/.textbook-loop"
mkdir -p "$CATALOG/sd/g11" && cp -R "$CATALOG/sd/g12/alpha" "$CATALOG/sd/g11/gamma"
echo sd-g11-gamma > "$CATALOG/.work/.textbook-loop/first"
ok "a book put first in the app goes ahead of a higher grade" 'loop --next | grep -q "^g11 gamma first"'
ok "naming a grade and subject wins over it" 'loop --next --grade g12 --subject alpha | grep -q "^g12 alpha "'
}

stall() {
title "a book that never moves"
new_catalog; staged alpha 0; rm "$CATALOG/.work/sd/g12/alpha/pages-md-verify/run.json"
for _ in 1 2 3; do loop --tick --force >/dev/null; done
ok "three idle runs are not enough" '[ -z "$(loop --blocked)" ] && [ "$(status)" = fail ]'
loop --tick --force >/dev/null
ok "the next one sets it aside" 'loop --blocked | grep -q "sd-g12-alpha.*changed nothing"'
loop --unblock sd-g12-alpha >/dev/null
ok "a person can unblock it" 'loop --next | grep -q "^g12 alpha "'
echo 'exit 1' > "$FAKE/claude-does"
for _ in 1 2 3 4 5; do loop --tick --force >/dev/null; done
ok "a claude that dies never blocks the book" '[ -z "$(loop --blocked)" ]'
echo 'date +%s%N >> "$CATALOG/.work/sd/g12/alpha/pages-md/1.md"' > "$FAKE/claude-does"
loop --tick --force >/dev/null
ok "a run that only repairs pages counts as progress" '[ "$(status)" = ok ]'

}

study() {
title "a checked book gets its lesson pack"
new_catalog
B=sd/g12/alpha; mkdir -p "$CATALOG/$B/c1/l1"
python3 - "$T/engine.json" <<'PY'
import json,sys;d=json.load(open(sys.argv[1]));d['textbook']['study']={'books':['sd-g12-alpha'],'max_batches':2};json.dump(d,open(sys.argv[1],'w'))
PY
books() { echo "{\"books\":[{\"id\":\"sd-g12-alpha\",\"path\":\"$B\",\"stages\":{\"verify\":$1,\"lessons\":true,\"study\":$2}}]}" > "$FAKE/books.json"; }
echo '[{"packs":1,"lessons":1,"questions":9}]' > "$FAKE/study.json"
echo 'echo pack > "$CATALOG/sd/g12/alpha/c1/l1/summary.md"; echo mine > "$CATALOG/sd/g12/alpha/notes.txt"' > "$FAKE/claude-does"
books false false; staged alpha 0; loop --study >/dev/null
ok "not before its text is fully checked" '[ ! -f "$FAKE/claude.log" ]'
books true false; loop --tick --force >/dev/null
ok "the pack and the exams are committed" 'git -C "$T/remote.git" ls-tree -r --name-only main | grep -q "$B/c1/l1/summary.md" && git -C "$T/remote.git" ls-tree -r --name-only main | grep -q "$B/exams.json"'
ok "nothing else in the folder is" '! git -C "$T/remote.git" ls-tree -r --name-only main | grep -q notes.txt'
ok "it is published and reported" 'grep -q "publish:cdn $B --apply" "$FAKE/pnpm.log" && grep -q "1 of 1 lessons have a checked pack, 9 questions; published" "$FAKE/comments"'
echo true > "$FAKE/claude-does"; books true false; loop --study >/dev/null; rm -f "$FAKE/claude.log"; loop --study >/dev/null
ok "a pack run that adds nothing is not repeated every night" '[ ! -f "$FAKE/claude.log" ]'
loop --unblock sd-g12-alpha >/dev/null
books true true; rm -f "$FAKE/claude.log"; loop --study >/dev/null
ok "a finished book is left alone" '[ ! -f "$FAKE/claude.log" ]'
facts() { sed -i '' "s/\"stages\"/\"facts\":{\"lessons\":2,\"materials\":$1,\"materialsWaiting\":$2},\"stages\"/" "$FAKE/books.json"; }
echo 'mkdir -p "$CATALOG/.work/materials/sd/g12/alpha/c1-l2"; echo "[]" > "$CATALOG/.work/materials/sd/g12/alpha/c1-l2/pending.json"' > "$FAKE/claude-does"
books true true; facts 1 0; : > "$FAKE/pnpm.log"; loop --study >/dev/null
ok "then its free materials are searched" 'grep -q textbook-materials "$FAKE/claude.log"'
ok "and nothing found is published" '! grep -q publish:cdn "$FAKE/pnpm.log"'
rm "$FAKE/claude.log"; books true true; facts 1 1; loop --study >/dev/null
ok "links that wait for a person start nothing" '[ ! -f "$FAKE/claude.log" ]'
echo true > "$FAKE/claude-does"; books true true; facts 1 0; loop --study >/dev/null; rm -f "$FAKE/claude.log"; loop --study >/dev/null
ok "a search that finds nothing is not repeated every night" '[ ! -f "$FAKE/claude.log" ]'
for f in loop land; do
ok "$f.sh finds md5 with the scheduler's short path" 'PATH=/usr/bin:/bin /bin/bash -c "$(grep "^export PATH" "$HERE/$f.sh" | cut -d"#" -f1); command -v md5" | grep -q md5'
done
}

"$1"
printf '%s  %s passed, %s failed\n' "$OUT" "$pass" "$fail"; [ "$fail" = 0 ]
