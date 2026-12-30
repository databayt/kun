#!/usr/bin/env python3
"""Decide what is still open in a book from the verdict files, and stamp it on the twin.

    python3 textbook-settle.py <book-dir> [--judged 23,44] [--reviewed 2026-12-22] [--json] [--dry-run]
    python3 textbook-settle.py <book-dir> --snapshot 23,44     before an adjudicator looks: remember those pages

Reads   pages-md-verify/run.json (the last persisted run) and pages-md-verify/<N>.json (one verdict per page).
Writes  run.json (unresolved, unreadable, unsettled) and textbook.md, re-assembled with its grade.

A page ends in one of three states:
  settled     every hunk was decided against the print
  unreadable  the ink is there and nobody can read it, even in a high-density crop; published with its mark
  disputed    two readings and no decision, no verdict at all, or an "unreadable" claim without its proof
Only disputed pages count as unsettled. A page the linter still suspects is settled once an adjudicator
looked again and left it alone: the scan outranks the heuristic. "Left it alone" is measured (the page's hash
before and after the look), never taken from the verdict's own `changed`, which adjudicators carry over from an
earlier pass. The linter runs again here, so a page it no longer suspects is settled too.
"""
import argparse
import hashlib
import json
import pathlib
import re
import subprocess
import sys

MARK = re.compile(r'\[(?:غير مقروء|illegible|ناخوانا|לא קריא|ناقابل مطالعہ)\]')


def page_hash(book, page):
    f = book / 'pages-md' / f'{page}.md'
    return hashlib.sha1(f.read_bytes()).hexdigest() if f.exists() else None


def snapshot(book, pages):
    f = book / 'pages-md-verify' / 'looked.json'
    seen = json.loads(f.read_text(encoding='utf-8')) if f.exists() else {}
    seen.update({str(p): page_hash(book, p) for p in pages})
    f.write_text(json.dumps(seen, indent=1) + '\n', encoding='utf-8')


def left_alone(book):
    """Pages whose text is still what it was before the last adjudicator looked."""
    f = book / 'pages-md-verify' / 'looked.json'
    seen = json.loads(f.read_text(encoding='utf-8')) if f.exists() else {}
    return {int(p) for p, h in seen.items() if h and h == page_hash(book, p)}


def lint_suspects(book):
    """What the linter suspects now, or None when it cannot say (no page images here)."""
    done = subprocess.run([sys.executable, str(pathlib.Path(__file__).with_name('md-structure.py')), 'lint', str(book), '--grid', '--json'],
                          capture_output=True, text=True)
    out = json.loads(done.stdout) if done.returncode == 0 else {}
    return set(out['suspectPages']) if out.get('pages') else None


def classify(book, run, judged=(), suspects=None):
    """-> (disputed {page: why}, unreadable [page])"""
    verify = book / 'pages-md-verify'
    verdicts = {}
    for f in verify.glob('*.json'):
        if f.stem.isdigit():
            verdicts[int(f.stem)] = json.loads(f.read_text(encoding='utf-8'))

    disputed, unreadable = {}, []
    for page, v in sorted(verdicts.items()):
        if v.get('unresolved'):
            disputed[page] = f"{v['unresolved']} hunks undecided"
        elif v.get('unreadable'):
            text = book / 'pages-md' / f'{page}.md'
            if not text.exists() or not MARK.search(text.read_text(encoding='utf-8')):
                disputed[page] = 'called unreadable, but the page carries no mark'
            elif not list((book / 'crops').glob(f'{page}.*.webp')):
                disputed[page] = 'called unreadable without a high-density crop'
            else:
                unreadable.append(page)

    for page in run.get('unjudged') or []:
        if page not in judged:
            disputed.setdefault(page, 'the adjudicator never answered')
    alone = left_alone(book)
    for page in run.get('stillSuspect') or []:
        v = verdicts.get(page)
        if suspects is not None and page not in suspects:
            continue
        if page not in judged and (not v or (v.get('changed') and page not in alone)):
            disputed.setdefault(page, 'structure still suspect after its last repair')
    return disputed, [p for p in unreadable if p not in disputed]


def assemble_args(run):
    """The front matter and notes of textbook.md, all of it from run.json."""
    args = ['--agreement', str(run['agreement']), '--agreement-n', str(run['agreementN'])]
    risk = run.get('riskAgreement')
    notes = [
        f"Headline agreement is the RANDOM sample only ({run['agreementN']} pages); the risk-weighted tail scored "
        f"{'n/a' if risk is None else risk} over {run.get('riskN', 0)} suspect pages and is not part of the grade.",
        f"Failure classes on the sample: {json.dumps(run.get('classes') or {})}. {run.get('repaired', 0)} pages repaired "
        "by adjudication against the scan; post-repair text is NOT independently re-scored.",
    ]
    if run['unresolved']:
        notes.append(f"Disputed after adjudication: pages {', '.join(map(str, run['unresolved']))}.")
    if run['unreadable']:
        notes.append(f"Print unreadable even in a high-density crop, marked in the text: pages {', '.join(map(str, run['unreadable']))}.")
        args += ['--unreadable-pages', ','.join(map(str, run['unreadable']))]
    if run.get('unreadableReviewed'):
        args += ['--unreadable-reviewed', run['unreadableReviewed']]
    if run.get('mirrored'):
        notes.append(f"Table direction verified by right-edge crops; mirrored tables reversed on pages {', '.join(map(str, run['mirrored']))}.")
    if run.get('model') and run['model'] != 'session':
        args += ['--model', run['model']]
    if run.get('coverage') == 'full':
        args += ['--coverage', 'full', '--verified-pages', str(run['verifiedPages']), '--unsettled', str(run['unsettled'])]
    for n in notes:
        args += ['--note', n.replace('"', "'")]
    return args


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('book')
    ap.add_argument('--judged', default='', help='pages an adjudicator settled after the run: no longer unjudged or suspect')
    ap.add_argument('--reviewed', help='date a person accepted this many unreadable pages')
    ap.add_argument('--snapshot', help='pages an adjudicator is about to look at; writes looked.json and nothing else')
    ap.add_argument('--json', action='store_true')
    ap.add_argument('--dry-run', action='store_true')
    a = ap.parse_args()

    book = pathlib.Path(a.book).expanduser()
    if a.snapshot is not None:
        return snapshot(book, [int(p) for p in a.snapshot.split(',') if p])
    path = book / 'pages-md-verify' / 'run.json'
    run = json.loads(path.read_text(encoding='utf-8'))
    judged = {int(p) for p in a.judged.split(',') if p}
    disputed, unreadable = classify(book, run, judged, lint_suspects(book) if run.get('stillSuspect') else None)

    run['unjudged'] = [p for p in run.get('unjudged') or [] if p not in judged]
    run['stillSuspect'] = [p for p in run.get('stillSuspect') or [] if p not in judged]
    run['unresolved'] = sorted(disputed)
    run['unreadable'] = unreadable
    if a.reviewed:
        run['unreadableReviewed'] = a.reviewed
    if run.get('coverage') == 'full':
        run['unsettled'] = len(disputed)

    if not a.dry_run:
        path.write_text(json.dumps(run, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
        done = subprocess.run([sys.executable, str(pathlib.Path(__file__).with_name('textbook-assemble.py')), str(book),
                               *assemble_args(run)], capture_output=True, text=True)
        if done.returncode:
            sys.exit(f'assemble failed: {done.stderr.strip()}')

    out = {'book': book.name, 'disputed': {str(k): v for k, v in disputed.items()}, 'unreadable': unreadable}
    print(json.dumps(out, ensure_ascii=False) if a.json else
          f"{book.name}: {len(disputed)} disputed, {len(unreadable)} unreadable\n" +
          '\n'.join(f'  p{k}: {v}' for k, v in disputed.items()))


if __name__ == '__main__':
    main()
