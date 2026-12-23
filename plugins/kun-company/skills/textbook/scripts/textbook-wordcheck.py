#!/usr/bin/env python3
"""Words both model reads got wrong together, found with the PDF's own text. 0 tokens.

Two reads that make the same slip agree, so md-agreement.py cannot see it. A PDF with a usable text
layer can: its letters are scrambled (lam-alef swapped, some glyphs lost) but in a regular way, so a
word is compared as a bag of letters with the scrambled ones left out. Every line printed is a
SUSPECT to look up in the print, never a correction: the layer also splits words.

Usage: textbook-wordcheck.py <book-dir> [--json] [--min-overlap 0.8]
"""
import argparse, difflib, json, re, subprocess, sys, unicodedata
from collections import Counter
from pathlib import Path

SAME = str.maketrans({**{c: 'س' for c in 'سشصض'}, 'ة': 'ه', 'ى': 'ي', 'ئ': 'ي', 'ؤ': 'و'})


def words(text):
    text = unicodedata.normalize('NFKC', text)
    text = ''.join(c for c in text if unicodedata.category(c) not in ('Mn', 'Cf') and c != 'ـ')
    return re.findall(r'[\u0621-\u064a\ufffd]+', text)


def key(word):
    """The letters that survive the scrambling, order dropped (the layer swaps neighbours)."""
    return ''.join(sorted(re.sub('[\ufffdاأإآءل]', '', word).translate(SAME))).replace('وو', 'و')


def one_letter_apart(a, b):
    ca, cb = Counter(a), Counter(b)
    return sum((ca - cb).values()) == 1 and sum((cb - ca).values()) == 1


def suspects(layer, twin, running=frozenset()):
    """(kind, layer words, twin words) where the two texts differ by more than a split word."""
    a = [w for w in words(layer) if key(w)]
    b = [w for w in words(twin) if key(w)]
    ka, kb = [key(w) for w in a], [key(w) for w in b]
    ca, cb = Counter(ka), Counter(kb)
    out = []
    for op, x0, x1, y0, y1 in difflib.SequenceMatcher(None, ka, kb, autojunk=False).get_opcodes():
        if op == 'equal' or Counter(''.join(ka[x0:x1])) == Counter(''.join(kb[y0:y1])):
            continue
        # a word the other side holds elsewhere on the page has only moved
        la = [(k, w) for k, w in zip(ka[x0:x1], a[x0:x1]) if ca[k] > cb[k] and k not in running]
        lb = [(k, w) for k, w in zip(kb[y0:y1], b[y0:y1]) if cb[k] > ca[k]]
        for k, w in la:
            near = [v for j, v in lb if len(k) > 1 and one_letter_apart(k, j)]
            # a letter lost or doubled is a real slip only when nothing beside it holds the rest
            grown = [v for j, v in lb if len(k) > 2 and sum(((Counter(k) - Counter(j)) + (Counter(j) - Counter(k))).values()) == 1]
            if near:
                out.append(('letter', w, near[0]))
            elif grown:
                out.append(('length', w, grown[0]))
            elif not lb and len(k) > 2:
                out.append(('missing', w, ''))
        if not la and op == 'insert' and lb and y1 - y0 <= 2:
            out.append(('added', '', ' '.join(w for _, w in lb)))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('book')
    ap.add_argument('--json', action='store_true')
    ap.add_argument('--min-overlap', type=float, default=0.8)
    a = ap.parse_args()
    book = Path(a.book).expanduser().resolve()
    pdf = book / 'textbook.pdf'
    if not pdf.exists():
        sys.exit(f'no textbook.pdf in {book}')
    layer = subprocess.run(['pdftotext', '-layout', str(pdf), '-'], capture_output=True).stdout.decode('utf-8', 'replace').split('\f')
    seen = Counter(k for page in layer for k in {key(w) for w in words(page)} if k)
    running = {k for k, n in seen.items() if n >= 0.6 * len(layer)}
    pages, usable = {}, 0
    for i, text in enumerate(layer, 1):
        f = book / 'pages-md' / f'{i}.md'
        if not f.exists():
            continue
        md = re.sub(r'!\[[^\]]*\]\([^)]*\)', '', f.read_text(encoding='utf-8')).replace('[غير مقروء]', '')
        kb = Counter(key(w) for w in words(md) if key(w))
        if sum(kb.values()) < 15:
            continue
        if sum((kb & Counter(key(w) for w in words(text))).values()) / sum(kb.values()) < a.min_overlap:
            continue
        usable += 1
        found = suspects(text, md, running)
        if found:
            pages[i] = found
    if a.json:
        print(json.dumps({'book': book.name, 'usablePages': usable, 'pages': pages}, ensure_ascii=False))
        return
    for n, found in pages.items():
        for kind, w, v in found:
            print(n, kind, w or '-', v or '-', sep=' | ')
    print(f'{book.name}: {usable} pages with usable text, {sum(map(len, pages.values()))} suspects on {len(pages)} pages')


if __name__ == '__main__':
    main()
