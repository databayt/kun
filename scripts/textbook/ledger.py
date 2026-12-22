#!/usr/bin/env python3
"""The textbook loop's memory: attempts, blocks and human decisions, one small file per book.

    ledger.py blocked <id> <staged-textbook.md>        exit 0 and print the reason when the book is blocked
    ledger.py block   <id> <staged-textbook.md> <reason>
    ledger.py unblock <id>
    ledger.py stall   <id> <progress-token> <limit>    exit 0 when <limit> runs in a row changed nothing
    ledger.py list                                     every blocked book

Files live in $CATALOG/.work/ledger/<id>.json. Everything else about a book is read from its own files.
A block holds only for the staged twin it was given for: when that file changes, the block is gone.
"""
import datetime
import hashlib
import json
import os
import pathlib
import sys

ROOT = pathlib.Path(os.environ.get('CATALOG') or pathlib.Path.home() / 'catalog') / '.work' / 'ledger'


def load(book):
    f = ROOT / f'{book}.json'
    return json.loads(f.read_text(encoding='utf-8')) if f.exists() else {'id': book}


def save(entry):
    ROOT.mkdir(parents=True, exist_ok=True)
    f = ROOT / f"{entry['id']}.json"
    tmp = f.with_suffix('.tmp')
    tmp.write_text(json.dumps(entry, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    tmp.replace(f)


def digest(path):
    p = pathlib.Path(path)
    return hashlib.md5(p.read_bytes()).hexdigest() if p.exists() else ''


def main(argv):
    cmd, rest = argv[0], argv[1:]
    if cmd == 'list':
        for f in sorted(ROOT.glob('*.json')):
            e = json.loads(f.read_text(encoding='utf-8'))
            if e.get('blocked'):
                print(f"{e['id']}\t{e['blocked']['on']}\t{e['blocked']['reason']}")
        return 0
    if cmd not in ('blocked', 'block', 'unblock', 'stall'):
        sys.exit(__doc__)
    entry = load(rest[0])
    if cmd == 'blocked':
        b = entry.get('blocked')
        if b and b['twin'] == digest(rest[1]):
            print(b['reason'])
            return 0
        return 1
    if cmd == 'block':
        entry['blocked'] = {'reason': rest[2], 'on': datetime.date.today().isoformat(), 'twin': digest(rest[1])}
        entry.pop('stall', None)
    elif cmd == 'unblock':
        entry.pop('blocked', None)
        entry.pop('stall', None)
    elif cmd == 'stall':
        s = entry.get('stall') or {}
        runs = s.get('runs', 0) + 1 if s.get('token') == rest[1] else 0
        entry['stall'] = {'token': rest[1], 'runs': runs}
        save(entry)
        return 0 if runs >= int(rest[2]) else 1
    save(entry)
    return 0


if __name__ == '__main__':
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    sys.exit(main(sys.argv[1:]))
