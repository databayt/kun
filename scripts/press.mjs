#!/usr/bin/env node

/**
 * press — an HTML page set to a print PDF, a check a printer would make, and a fixed-layout e-book. Local, $0.
 *
 *   node scripts/press.mjs plan  --pages 48 [--binding rtl]
 *   node scripts/press.mjs pdf   issue.html --trim 200x275 [--bleed 3] [--binding rtl] --out issue.pdf [--title "…"]
 *   node scripts/press.mjs check issue.pdf  --trim 200x275 [--bleed 3] [--binding rtl] [--pages 48] [--dpi 300]
 *   node scripts/press.mjs epub  issue.pdf  --title "…" --author "…" [--lang ar] [--binding rtl] [--out issue.epub]
 *
 * The HTML's side of the contract, so one file prints at home and at a press:
 *   - each printed page is one <section>, `width: calc(<trim width> + 2 * var(--bleed, 0mm))`, the height the same way
 *   - backgrounds and full-width pictures fill the section; words keep `var(--bleed, 0mm)` more margin
 *   - everything it needs is inside it or beside it: nothing is fetched from the web
 * This tool sets --bleed and the @page size. Beside the PDF it writes <out>.pages.json, each page's words, which the
 * e-book reads aloud as the picture's alternative text.
 *
 * It does not convert colour: the PDF is RGB until a printer names a profile. Sizes are millimetres.
 * Every command prints one JSON last line. Exit 0 = good · 1 = a check failed · 2 = nothing was made.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PT = 72 / 25.4;
const mm = (pt) => pt / PT;
const near = (a, b, by = 0.3) => Math.abs(a - b) <= by;

export function parse(argv) {
  const [command, ...rest] = argv;
  const o = { command, _: [], binding: 'ltr', bleed: 3, dpi: 300, lang: 'en' };
  const known = ['trim', 'bleed', 'binding', 'out', 'title', 'author', 'pages', 'dpi', 'lang'];
  for (let i = 0; i < rest.length; i++) {
    if (!rest[i].startsWith('--')) {
      o._.push(rest[i]);
      continue;
    }
    const k = rest[i].slice(2);
    const v = rest[++i];
    if (!known.includes(k)) throw new Error(`unknown argument --${k}`);
    if (v === undefined) throw new Error(`--${k} needs a value`);
    o[k] = v;
  }
  for (const k of ['bleed', 'dpi', 'pages']) {
    if (o[k] === undefined) continue;
    o[k] = Number(o[k]);
    if (!Number.isFinite(o[k]) || o[k] < 0) throw new Error(`--${k} must be a number`);
  }
  if (!['ltr', 'rtl'].includes(o.binding)) throw new Error('--binding is ltr or rtl');
  if (o.trim) {
    const m = /^(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)$/.exec(o.trim);
    if (!m) throw new Error('--trim is WIDTHxHEIGHT in millimetres, such as 200x275');
    o.trim = [Number(m[1]), Number(m[2])];
  }
  return o;
}

/** A stapled booklet: pages in fours, which pages face each other, and which share a sheet. Left is named first. */
export function plan(wanted, binding = 'ltr') {
  if (!Number.isInteger(wanted) || wanted < 1) throw new Error('--pages must be a whole number');
  const pages = Math.max(4, Math.ceil(wanted / 4) * 4);
  const lay = (first, second) => (binding === 'rtl' ? [second, first] : [first, second]);
  const facing = [];
  for (let p = 2; p < pages; p += 2) facing.push(lay(p, p + 1));
  const sheets = [];
  for (let i = 0; i < pages / 4; i++) {
    const a = 1 + i * 2;
    sheets.push({ outside: lay(pages - a + 1, a), inside: lay(a + 1, pages - a) });
  }
  return { pages, blanks: pages - wanted, sheets, facing, centre: facing[(pages / 2 - 2) / 2] };
}

const tool = (bin, args, opts = {}) => execFileSync(bin, args, { encoding: 'utf8', maxBuffer: 1 << 28, ...opts });

async function makePdf(o) {
  const [from] = o._;
  if (!from || !o.trim || !o.out) throw new Error('usage: press.mjs pdf <file.html> --trim 200x275 --out file.pdf');
  if (!fs.existsSync(from)) throw new Error(`no such file: ${from}`);
  const { chromium } = await import('playwright-core');
  const { PDFDocument, PDFName } = await import('pdf-lib');
  const [w, h] = o.trim.map((x) => x + 2 * o.bleed);
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  let raw;
  let words;
  const missing = [];
  try {
    const page = await browser.newPage();
    // nothing comes from the web: a font or picture that needs it would print differently tomorrow
    await page.route(/^https?:/, (r) => {
      missing.push(r.request().url().slice(0, 120));
      return r.abort();
    });
    page.on('requestfailed', (r) => r.url().startsWith('file:') && missing.push(r.url()));
    await page.goto(pathToFileURL(path.resolve(from)).href, { waitUntil: 'load' });
    await page.addStyleTag({ content: `:root{--bleed:${o.bleed}mm}@page{size:${w}mm ${h}mm;margin:0}` });
    await page.emulateMedia({ media: 'print' });
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all([...document.images].map((i) => i.decode().catch(() => {})));
    });
    const broken = await page.evaluate(() => [...document.images].filter((i) => !i.naturalWidth).map((i) => i.src.slice(0, 120)));
    if (missing.length || broken.length) throw new Error(`the page needs what is not there: ${[...new Set([...missing, ...broken])].slice(0, 5).join(', ')}`);
    words = await page.evaluate(() => [...document.querySelectorAll('section')].map((s) => s.innerText.replace(/\s+/g, ' ').trim()));
    raw = await page.pdf({ preferCSSPageSize: true, printBackground: true });
  } finally {
    await browser.close();
  }
  const doc = await PDFDocument.load(raw);
  const b = o.bleed * PT;
  for (const p of doc.getPages()) {
    const { width, height } = p.getSize();
    p.setBleedBox(0, 0, width, height);
    p.setTrimBox(b, b, width - 2 * b, height - 2 * b);
  }
  if (o.title) doc.setTitle(o.title, { showInWindowTitleBar: true });
  // The cover stands alone and the rest open as pairs, from the binding's own side.
  doc.catalog.getOrCreateViewerPreferences().setReadingDirection(o.binding === 'rtl' ? 'R2L' : 'L2R');
  doc.catalog.set(PDFName.of('PageLayout'), PDFName.of('TwoPageRight'));
  fs.mkdirSync(path.dirname(path.resolve(o.out)), { recursive: true });
  fs.writeFileSync(o.out, await doc.save());
  const pages = doc.getPageCount();
  if (words.length !== pages) throw new Error(`${words.length} sections became ${pages} pages: one is taller than its page, or the page has other blocks`);
  fs.writeFileSync(`${o.out}.pages.json`, JSON.stringify(words, null, 1));
  return { ok: true, file: path.resolve(o.out), pages, trim: o.trim, bleed: o.bleed, binding: o.binding };
}

/** A binary PPM's size and pixels. */
export function ppm(buf) {
  const head = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(buf.subarray(0, 40).toString('latin1'));
  if (!head) throw new Error('not a PPM');
  return { w: Number(head[1]), h: Number(head[2]), px: buf.subarray(head[0].length) };
}
/**
 * The edges where a picture or colour reaches the cut but the bleed beyond it is bare white. It looks a millimetre in from the
 * paper's edge (3 px at 72 dpi): Chrome rounds a page up by part of a point, and that hairline is not a fault.
 */
export function bareEdges({ w, h, px }, inset) {
  const at = (x, y) => [0, 1, 2].map((c) => px[(y * w + x) * 3 + c]);
  const white = (p) => p.every((v) => v >= 254);
  const inked = (p) => p.some((v) => v < 235);
  const sides = {
    top: [w, (i) => [i, inset + 2], (i) => [i, 3]],
    bottom: [w, (i) => [i, h - 3 - inset], (i) => [i, h - 4]],
    left: [h, (i) => [inset + 2, i], (i) => [3, i]],
    right: [h, (i) => [w - 3 - inset, i], (i) => [w - 4, i]],
  };
  return Object.entries(sides).flatMap(([side, [n, inside, outside]]) => {
    let bare = 0;
    for (let i = 0; i < n; i++) if (inked(at(...inside(i))) && white(at(...outside(i)))) bare++;
    return bare > n * 0.05 ? [side] : [];
  });
}

async function check(o) {
  const [file] = o._;
  if (!file || !o.trim) throw new Error('usage: press.mjs check <file.pdf> --trim 200x275 [--pages 48]');
  const { PDFDocument, PDFName } = await import('pdf-lib');
  const doc = await PDFDocument.load(fs.readFileSync(file));
  const list = doc.getPages();
  const rows = [];
  const say = (name, state, detail) => rows.push({ check: name, state, detail });
  const test = (name, ok, detail) => say(name, ok ? 'pass' : 'fail', detail);

  test('pages in fours', list.length % 4 === 0, `${list.length} pages${list.length % 4 ? `: add ${4 - (list.length % 4)}` : ''}`);
  if (o.pages) test('page count', list.length === o.pages, `${list.length}, asked for ${o.pages}`);
  const off = (want, box) => list.flatMap((p, i) => {
    const b = box(p);
    return near(mm(b.width), want[0]) && near(mm(b.height), want[1]) ? [] : [`${i + 1} (${mm(b.width).toFixed(1)}×${mm(b.height).toFixed(1)})`];
  });
  const cut = off(o.trim, (p) => p.getTrimBox());
  test('trim size', !cut.length, cut.length ? `not ${o.trim.join('×')} mm: page ${cut.slice(0, 4).join(', ')}` : `${o.trim.join('×')} mm`);
  const full = off(o.trim.map((x) => x + 2 * o.bleed), (p) => p.getBleedBox());
  test('bleed', !full.length, full.length ? `not ${o.bleed} mm on every side: page ${full.slice(0, 4).join(', ')}` : `${o.bleed} mm on every side`);
  const dir = doc.catalog.getViewerPreferences()?.getReadingDirection() ?? 'L2R';
  test('binding side', String(dir) === (o.binding === 'rtl' ? 'R2L' : 'L2R'), `${dir}, asked for ${o.binding}`);

  const fonts = tool('pdffonts', [file]).split('\n').slice(2).filter(Boolean);
  // read from the right: a font's name and type may hold spaces
  const loose = fonts.filter((l) => l.trim().split(/\s+/).at(-5) !== 'yes');
  test('fonts inside', !loose.length, loose.length ? loose.map((l) => l.split(/\s+/)[0]).join(', ') : `${new Set(fonts.map((l) => l.split(/\s+/)[0])).size} fonts, all embedded`);
  if (fonts.some((l) => / Type 3 /.test(l))) say('font kind', 'warn', 'Type 3: the letters are shapes and print sharp, but some presses refuse the kind. Ask the printer');

  const pics = tool('pdfimages', ['-list', file]).split('\n').slice(2).filter(Boolean).map((l) => l.trim().split(/\s+/)).filter((c) => c[2] === 'image');
  const soft = pics.filter((c) => Math.min(Number(c[12]), Number(c[13])) < o.dpi * 0.98);
  test('picture sharpness', !soft.length, soft.length ? `under ${o.dpi} dpi: ${soft.slice(0, 5).map((c) => `page ${c[0]} ${c[3]}×${c[4]} at ${Math.min(c[12], c[13])}`).join('; ')}${soft.length > 5 ? ` and ${soft.length - 5} more` : ''}` : `${pics.length} pictures, all ${o.dpi} dpi or more`);
  const rgb = pics.some((c) => c[5] === 'rgb');
  const intent = doc.catalog.has(PDFName.of('OutputIntents'));
  if (rgb || !intent) say('colour', 'warn', 'RGB with no press profile: the printer converts it, or names a profile first');

  if (o.bleed > 0) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'press-'));
    try {
      tool('pdftoppm', ['-r', '72', file, path.join(tmp, 'p')]);
      const bare = fs.readdirSync(tmp).sort().flatMap((f, i) => {
        const sides = bareEdges(ppm(fs.readFileSync(path.join(tmp, f))), Math.round(o.bleed * PT));
        return sides.length ? [`${i + 1} (${sides.join(', ')})`] : [];
      });
      test('ink reaches the bleed', !bare.length, bare.length ? `a picture or colour stops at the cut: page ${bare.slice(0, 6).join(', ')}` : 'on every page');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
  for (const r of rows) console.log(`${{ pass: '✓', warn: '!', fail: '✗' }[r.state]} ${r.check}: ${r.detail}`);
  return { ok: !rows.some((r) => r.state === 'fail'), file: path.resolve(file), pages: list.length, failed: rows.filter((r) => r.state === 'fail').map((r) => r.check), warned: rows.filter((r) => r.state === 'warn').map((r) => r.check) };
}

async function epub(o) {
  const [file] = o._;
  if (!file || !o.title || !o.author) throw new Error('usage: press.mjs epub <file.pdf> --title "…" --author "…" [--lang ar] [--binding rtl]');
  const { PDFDocument } = await import('pdf-lib');
  const list = (await PDFDocument.load(fs.readFileSync(file))).getPages();
  const out = path.resolve(o.out ?? file.replace(/\.pdf$/i, '') + '.epub');
  const words = fs.existsSync(`${file}.pages.json`) ? JSON.parse(fs.readFileSync(`${file}.pages.json`, 'utf8')) : [];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'press-'));
  try {
    // A screen shows the cut page, never the bleed. 200 dpi is 1575 px across at 20 cm: sharp on a tablet, small to send.
    const dpi = 200;
    const px = (pt) => Math.round((pt * dpi) / 72);
    const t = list[0].getTrimBox();
    const top = list[0].getHeight() - t.y - t.height;
    tool('pdftoppm', ['-r', String(dpi), '-x', px(t.x), '-y', px(top), '-W', px(t.width), '-H', px(t.height), '-jpeg', '-jpegopt', 'quality=88', file, path.join(tmp, 'p')].map(String));
    const images = fs.readdirSync(tmp).filter((f) => f.endsWith('.jpg')).sort();
    if (images.length < 2) throw new Error('an e-book needs a cover and at least one page');
    const book = {
      title: o.title,
      author: o.author,
      language: o.lang,
      direction: o.binding,
      book_type: 'children',
      cover: images[0],
      pages: images.slice(1).map((image, i) => ({ image, ...(words[i + 1] ? { text: words[i + 1] } : {}) })),
    };
    fs.writeFileSync(path.join(tmp, 'book.json'), JSON.stringify(book));
    const made = spawnSync('python3', ['-I', path.join(HERE, 'press', 'build_fixed_epub.py'), '--config', path.join(tmp, 'book.json'), '--output', out], { encoding: 'utf8' });
    process.stdout.write(made.stdout ?? '');
    if (made.status !== 0) throw new Error((made.stderr || made.stdout || String(made.error)).trim().split('\n').at(-1));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  const checked = spawnSync('epubcheck', [out], { encoding: 'utf8' });
  if (checked.error) {
    console.log('! epubcheck is not installed (brew install epubcheck), so the official check did not run');
    return { ok: true, file: out, pages: list.length, epubcheck: 'not run' };
  }
  const said = `${checked.stdout}${checked.stderr}`;
  if (checked.status !== 0) console.log(said.split('\n').filter((l) => /ERROR|FATAL|WARNING/.test(l)).slice(0, 10).join('\n'));
  return { ok: checked.status === 0, file: out, pages: list.length, epubcheck: checked.status === 0 ? 'pass' : 'fail' };
}

const COMMANDS = {
  plan: (o) => {
    const p = plan(o.pages, o.binding);
    console.log(`${p.pages} pages on ${p.sheets.length} sheets${p.blanks ? `, ${p.blanks} to fill` : ''}. The middle pair is ${p.centre?.join(' and ') ?? 'pages 2 and 3'}.`);
    return { ok: true, ...p };
  },
  pdf: makePdf,
  check,
  epub,
};

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const o = parse(process.argv.slice(2));
    if (!Object.hasOwn(COMMANDS, o.command ?? '')) throw new Error(`say one of: ${Object.keys(COMMANDS).join(', ')}`);
    const r = await COMMANDS[o.command](o);
    console.log(JSON.stringify(r));
    process.exitCode = r.ok ? 0 : 1;
  } catch (e) {
    console.log(JSON.stringify({ ok: false, error: e.message }));
    process.exitCode = 2;
  }
}
