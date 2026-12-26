// node --test scripts/press.test.mjs        (the real run needs Chrome, poppler and python3; without them it is skipped)
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { bareEdges, parse, plan } from './press.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'press.mjs');
const dir = mkdtempSync(path.join(tmpdir(), 'press-test-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const press = (...args) => {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout, last: JSON.parse(r.stdout.trim().split('\n').at(-1)) };
};

test('pages come in fours, and a right-to-left book mirrors every pair', () => {
  const p = plan(6, 'rtl');
  assert.deepEqual([p.pages, p.blanks], [8, 2]);
  assert.deepEqual(p.facing, [[3, 2], [5, 4], [7, 6]]);
  assert.deepEqual(p.sheets, [{ outside: [1, 8], inside: [7, 2] }, { outside: [3, 6], inside: [5, 4] }]);
  assert.deepEqual(p.centre, [5, 4]);
  assert.deepEqual(plan(8, 'ltr').sheets[0], { outside: [8, 1], inside: [2, 7] });
  assert.equal(plan(48).sheets.length, 12);
  assert.deepEqual(plan(4).centre, [2, 3]);
});

test('a wrong word or size is refused', () => {
  assert.throws(() => parse(['pdf', 'a.html', '--trim', 'A4']), /millimetres/);
  assert.throws(() => parse(['pdf', '--binding', 'right']), /ltr or rtl/);
  assert.throws(() => parse(['pdf', '--colour', 'cmyk']), /unknown/);
  assert.equal(press('nothing').code, 2);
});

test('a picture that stops at the cut is seen, a white page is not blamed', () => {
  const [w, h, inset] = [60, 80, 8];
  const px = Buffer.alloc(w * h * 3, 255);
  assert.deepEqual(bareEdges({ w, h, px }, inset), []);
  for (let y = inset; y < 30; y++) for (let x = 0; x < w; x++) px.fill(90, (y * w + x) * 3, (y * w + x) * 3 + 3);
  assert.deepEqual(bareEdges({ w, h, px }, inset), ['top']);
});

const has = (bin, flag) => !spawnSync(bin, [flag]).error;
const ready = existsSync('/Applications/Google Chrome.app') && has('pdftoppm', '-v') && has('python3', '--version');
const html = (fill) => `<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><style>*{margin:0;box-sizing:border-box}
section{width:calc(100mm + 2*var(--bleed,0mm));height:calc(140mm + 2*var(--bleed,0mm));break-after:page;overflow:hidden;padding:20mm;position:relative}
section:last-child{break-after:auto}i{position:absolute;z-index:-1;inset:${fill};background:#02313b}</style>
<body>${['غلاف', 'واحد', 'اثنان', 'ثلاثة'].map((t) => `<section><i></i><p style="color:#fff">${t}</p></section>`).join('')}</body></html>`;

test('HTML becomes a press PDF, the check reads it, and the e-book turns right to left', { skip: !ready }, () => {
  const at = (f) => path.join(dir, f);
  writeFileSync(at('good.html'), html('0'));
  writeFileSync(at('bare.html'), html('3mm'));
  const size = ['--trim', '100x140', '--binding', 'rtl'];
  for (const n of ['good', 'bare']) assert.equal(press('pdf', at(`${n}.html`), ...size, '--out', at(`${n}.pdf`)).last.pages, 4);
  const good = press('check', at('good.pdf'), ...size, '--pages', '4');
  assert.equal(good.code, 0, good.out);
  assert.deepEqual(press('check', at('bare.pdf'), ...size).last.failed, ['ink reaches the bleed']);
  assert.deepEqual(press('check', at('good.pdf'), '--trim', '210x297').last.failed, ['trim size', 'bleed', 'binding side']);
  assert.equal(JSON.parse(readFileSync(at('good.pdf.pages.json'), 'utf8'))[1], 'واحد');
  const book = press('epub', at('good.pdf'), '--title', 'تجربة', '--author', 'فريق', '--lang', 'ar', '--binding', 'rtl');
  assert.equal(book.code, 0, book.out);
  assert.match(book.out, /direction rtl/);
  if (has('epubcheck', '--version')) assert.equal(book.last.epubcheck, 'pass');
});

test('a page that needs the web is refused, not printed without it', { skip: !ready }, () => {
  const f = path.join(dir, 'web.html');
  writeFileSync(f, html('0').replace('<body>', '<body><img src="https://example.com/a.png">'));
  const r = press('pdf', f, '--trim', '100x140', '--out', path.join(dir, 'web.pdf'));
  assert.equal(r.code, 2);
  assert.match(r.last.error, /example\.com/);
});
