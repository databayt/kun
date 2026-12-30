#!/usr/bin/env python3
"""textbook-localread.py — a free third read of a book's pages, on this computer, with a small Arabic OCR model.

  textbook-localread.py read  <book> --pages 48,57,110 [--force]    # pages-md-local/<N>.md, one page at a time
  textbook-localread.py score <book> [<book> …] [--json]            # which side it takes in disputes already judged

A WITNESS, never an author: nothing here writes pages-md, and no page is cleared on its word alone.
`score` uses the verdict files as the answer key. A judged hunk whose right and wrong wording differ is a question;
the local read "takes the right side" when its page holds the right wording more often than the other read did.

Model: Nuqta-Arabic-OCR-0.8B (Apache-2.0, arXiv 2612.03484) in llama.cpp, about 1.6 GB of memory at -c 8192.
Files in ~/models/nuqta-ocr-0.8b (TEXTBOOK_LOCAL_MODEL overrides), 0.77 GB, from huggingface.co/SalahALHaismawi/Nuqta-Arabic-OCR-0.8B-GGUF:
nuqta-ocr-0.8b-Q4_K_M.gguf and nuqta-ocr-0.8b-mmproj-f16.gguf. The server is started for the run and stopped after it.
Not adopted (engine.json textbook.routing.witness). On a 16 GB Mac check first: under 6 GB of free disk, swap growth can fill it.
"""
import argparse, base64, json, os, re, socket, subprocess, sys, time, unicodedata, urllib.request
from pathlib import Path

HOME = Path(os.environ.get('TEXTBOOK_LOCAL_MODEL') or Path.home() / 'models' / 'nuqta-ocr-0.8b')
PROMPT = ('Convert this document to Markdown: headings, paragraphs, lists and tables in reading order. '
          'Include only the diacritics visible in the image.')
PIXELS = 2.4e6  # the model card: larger is scaled down, smaller pages read worse


def words(text: str) -> str:
    """One spaced line of bare words and numbers: marks, tags, tatweel and diacritics gone, letters untouched."""
    text = re.sub(r'<[^>]+>', ' ', text)
    text = unicodedata.normalize('NFKC', text)
    text = re.sub(r'[ً-ْٰـ]', '', text)
    text = re.sub(r'(?<=[0-9٠-٩])[.,٫،](?=[0-9٠-٩])', '٫', text)
    text = re.sub(r'[^\w٫]+|_', ' ', text)
    return ' ' + ' '.join(text.split()) + ' '


def side(local: str, right: str, wrong: str):
    """'right' | 'wrong' | None (it holds neither, or both: it says nothing here)."""
    r, w = words(right), words(wrong)
    if r == w or not r.strip() or not w.strip():
        return None  # only spacing or punctuation differs: not a question for this reader
    has_r, has_w = r in local, w in local
    if has_r and has_w:  # one wording inside the other: the longer one decides
        return 'right' if w in r else 'wrong' if r in w else None
    return 'right' if has_r else 'wrong' if has_w else None


def questions(book: Path, page: int):
    f = book / 'pages-md-verify' / f'{page}.json'
    try:
        hunks = json.loads(f.read_text(encoding='utf-8')).get('hunks') or []
    except (OSError, ValueError):
        return
    for h in hunks:
        if not isinstance(h, dict) or h.get('class') not in ('wording', 'numeric', 'latin') or h.get('verdict') not in ('A', 'B'):
            continue
        a, b = h.get('a'), h.get('b')
        if isinstance(a, str) and isinstance(b, str) and 0 < len(a) < 60 and 0 < len(b) < 60:
            yield h['class'], *((a, b) if h['verdict'] == 'A' else (b, a))


def png(book: Path, n: int) -> bytes:
    import fitz
    page = fitz.open(book / 'textbook.pdf')[n - 1]
    z = (PIXELS / (page.rect.width * page.rect.height)) ** 0.5
    return page.get_pixmap(matrix=fitz.Matrix(z, z), alpha=False).tobytes('png')


class Server:
    def __enter__(self):
        files = {k: next(iter(sorted(p for p in HOME.glob('*.gguf') if ('mmproj' in p.name) == (k == 'eye'))), None) for k in ('model', 'eye')}
        if not all(files.values()):
            sys.exit(f'no model in {HOME}: a .gguf and its mmproj .gguf')
        with socket.socket() as s:
            s.bind(('127.0.0.1', 0)); self.port = s.getsockname()[1]
        self.proc = subprocess.Popen(['llama-server', '-m', files['model'], '--mmproj', files['eye'], '-c', '8192', '-np', '1', '--image-max-tokens', '4096',
                                      '--temp', '0', '--host', '127.0.0.1', '--port', str(self.port)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(120):
            if self.proc.poll() is not None:
                break
            try:
                urllib.request.urlopen(f'http://127.0.0.1:{self.port}/health', timeout=2); return self
            except OSError:
                time.sleep(0.5)
        self.__exit__(); sys.exit('llama-server did not start')

    def __exit__(self, *_):
        self.proc.terminate()
        try:
            self.proc.wait(10)
        except subprocess.TimeoutExpired:
            self.proc.kill()

    def read(self, image: bytes):
        body = {'temperature': 0, 'max_tokens': 3500, 'chat_template_kwargs': {'enable_thinking': False}, 'messages': [{'role': 'user', 'content': [
            {'type': 'image_url', 'image_url': {'url': 'data:image/png;base64,' + base64.b64encode(image).decode()}}, {'type': 'text', 'text': PROMPT}]}]}
        req = urllib.request.Request(f'http://127.0.0.1:{self.port}/v1/chat/completions', json.dumps(body).encode(), {'Content-Type': 'application/json'})
        c = json.load(urllib.request.urlopen(req, timeout=240))['choices'][0]
        text = re.sub(r'^\s*<think>.*?</think>\s*', '', c['message']['content'], flags=re.S)
        # a read that ran into the limit is a repetition loop: worse than no read
        return None if c.get('finish_reason') == 'length' else text


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest='cmd', required=True)
    r = sub.add_parser('read'); r.add_argument('book'); r.add_argument('--pages', required=True); r.add_argument('--force', action='store_true')
    s = sub.add_parser('score'); s.add_argument('books', nargs='+'); s.add_argument('--json', action='store_true')
    a = ap.parse_args()
    if a.cmd == 'read':
        book = Path(a.book).expanduser().resolve(); out = book / 'pages-md-local'; out.mkdir(exist_ok=True)
        todo = [n for n in map(int, filter(None, a.pages.split(','))) if a.force or not (out / f'{n}.md').exists()]
        if not todo:
            return
        with Server() as srv:
            for n in todo:
                t = time.time(); text = srv.read(png(book, n))
                if text:
                    (out / f'{n}.md').write_text(text.strip() + '\n', encoding='utf-8')
                print(f"{book.name} p{n}: {'read' if text else 'no usable read'} {time.time() - t:.1f}s", flush=True)
        return
    total = {}
    for b in a.books:
        book = Path(b).expanduser().resolve()
        for f in sorted((book / 'pages-md-local').glob('*.md')):
            local = words(f.read_text(encoding='utf-8'))
            for cls, right, wrong in questions(book, int(f.stem)):
                if words(right) == words(wrong):
                    continue
                row = total.setdefault((book.name, cls), {'right': 0, 'wrong': 0, 'silent': 0})
                row[side(local, right, wrong) or 'silent'] += 1
    if a.json:
        print(json.dumps([{'book': b, 'class': c, **v} for (b, c), v in sorted(total.items())])); return
    for (b, c), v in sorted(total.items()):
        print(f"{b:<22} {c:<8} right {v['right']:>3}  wrong {v['wrong']:>3}  silent {v['silent']:>3}")
    r, w = sum(v['right'] for v in total.values()), sum(v['wrong'] for v in total.values())
    print(f"all: right {r}, wrong {w}, silent {sum(v['silent'] for v in total.values())}" + (f" — {r / (r + w):.0%} of its answers" if r + w else ''))


if __name__ == '__main__':
    main()
