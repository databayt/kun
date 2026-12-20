// media-seats/chatgpt — ChatGPT (GPT Image) as a render seat, in the signed-in vault Chrome, on Abdout's own Plus plan.
// Same contract as gemini.mjs: { id, kinds, run, fix, fetch } -> { id, status: 'ok'|'failed'|'limited', ... }.
// DOM facts (checked 2026-12-02 on the logged-out page; the signed-in half is from the page's known structure and
// has NOT been run live because the vault Chrome is not signed in to ChatGPT yet — see content/docs/media-seats.mdx):
//   composer  = textbox "Ask ChatGPT" (was "Chat with ChatGPT" / #prompt-textarea) (ProseMirror), send = button "Send" (was "Send prompt"|"Send message")
//   attach    = button "Add files and more" -> menu "Add photos & files"; a hidden input[type=file] sits behind it
//   login     = banner buttons "Log in" / "Sign up for free" (no profile button)
//   result    = <img alt="Generated image ..."> inside the assistant turn; the full file is the img src, same-origin
// Selectors are role/aria based; the few testids come from scripts/web/adapters/chatgpt.js.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { home, saveAs } from '../lib/media-pack.mjs';
import { wait, parseReset, saveDownload } from './common.mjs';

const APP = 'https://chatgpt.com/';
const LIMIT = /(you['’]ve (hit|reached) (the|your|our)[^\n]*limit[^\n]*|(image generation|image generations)[^\n]*limit[^\n]*|limit[^\n]*(image generation|image generations)[^\n]*|too many (requests|messages)[^\n]*|you['’]re (sending|chatting) (messages )?too (fast|quickly)[^\n]*|(try|come back)[^\n]*(again )?(after|in|at|tomorrow)[^\n]*(\d{1,2}:\d{2}|hours?|minutes?|tomorrow)[^\n]*)/i;

class NeedsLogin extends Error {}
class Limited extends Error {}

const SHAPE = {
  '1:1': 'square 1:1',
  '16:9': 'wide landscape 16:9',
  '9:16': 'tall portrait 9:16',
  '4:3': 'landscape 4:3',
  '3:4': 'portrait 3:4',
  '3:2': 'landscape 3:2',
  '2:3': 'portrait 2:3',
  '21:9': 'ultra-wide 21:9',
};
export const shapeWords = (ratio) => (ratio ? `${SHAPE[ratio] || ratio} aspect ratio` : '');

const composer = (page) => page.getByRole('textbox', { name: /Chat with ChatGPT|Message ChatGPT|Ask ChatGPT|Ask anything/i }).or(page.locator('#prompt-textarea')).first();
const generated = (page) => page.locator('img[alt*="Generated image" i]');
const stopButton = (page) => page.getByRole('button', { name: /^Stop( streaming| generating| response|$)/i });

async function bodyText(page) {
  return page.locator('body').innerText().catch(() => '');
}

async function checkLimit(page) {
  // only the assistant's words and the page's banners count, never the user's own prompt
  const said = (await page.locator('[data-message-author-role="assistant"]').last().innerText().catch(() => '')) || '';
  const banner = (await page.locator('[role="alert"], [role="status"], [role="dialog"]').allInnerTexts().catch(() => [])).join('\n');
  const m = (said + '\n' + banner).match(LIMIT);
  if (m) {
    const text = (said + '\n' + banner);
    const at = text.indexOf(m[0]);
    throw new Limited(text.slice(at, at + 300).replace(/\s+/g, ' ').trim());
  }
}

// Open a page in the app and make sure there is a signed-in composer.
async function open(page, url) {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  const loginBtn = page.getByRole('button', { name: /^(Log in|Sign up for free)$/ }).or(page.getByRole('link', { name: /^(Log in|Sign up for free)$/ })).first();
  const box = composer(page);
  const t0 = Date.now();
  while (Date.now() - t0 < 40000) {
    if (/auth\.openai\.com|\/auth\/|\/log-?in/.test(page.url())) throw new NeedsLogin('needs login');
    if (await loginBtn.isVisible().catch(() => false)) throw new NeedsLogin('needs login');
    // signed in = composer there, and (after the page settled) no login button
    if (await box.isVisible().catch(() => false)) {
      await wait(3000);
      if (await loginBtn.isVisible().catch(() => false)) throw new NeedsLogin('needs login');
      return;
    }
    await wait(1000);
  }
  throw new Error('chatgpt: no composer after 40 s');
}

const chips = (page) => page.getByRole('button', { name: /^Remove (file|attachment|image|photo|.+\.(png|jpe?g|webp|gif)$)/i });

async function attach(page, files) {
  if (!files.length) return;
  const waitChips = async (n, ms) => {
    for (let t = 0; t < ms / 500; t++) {
      const uploading = await page.getByRole('progressbar').count();
      if ((await chips(page).count()) >= n && !uploading) return true;
      await wait(500);
    }
    return false;
  };
  // the hidden file input first: silent, no menu; the menu's file chooser is the fallback
  const input = page.locator('input[type="file"]').first();
  if (await input.count()) {
    await input.setInputFiles(files);
    if (await waitChips(files.length, 90000)) return;
  }
  await page.getByRole('button', { name: /Add files and more|Attach/i }).first().click();
  const picked = page.waitForEvent('filechooser', { timeout: 15000 });
  await page.getByRole('menuitem', { name: /Add photos|Upload|files/i }).filter({ visible: true }).first().click();
  await (await picked).setFiles(files);
  if (!(await waitChips(files.length, 90000))) throw new Error('attachments did not finish uploading');
}

// Send the text and wait for ONE more finished generated image than `before`.
async function sendAndWait(page, text, before) {
  const box = composer(page);
  await box.click();
  await box.fill(text);
  const send = page.getByRole('button', { name: /^Send( prompt| message)?$/ }).or(page.locator('[data-testid="send-button"]')).first();
  for (let i = 0; i < 40 && !(await send.isEnabled().catch(() => false)); i++) await wait(250);
  if (await send.isEnabled().catch(() => false)) await send.click();
  else await box.press('Enter');
  const t0 = Date.now();
  while (Date.now() - t0 < 6 * 60 * 1000) {
    await wait(3000);
    const busy = await stopButton(page).count();
    const n = await generated(page).count();
    if (!busy && n > before) {
      const ready = await generated(page).last().evaluate((el) => el.complete && el.naturalWidth >= 512).catch(() => false);
      if (ready) {
        await wait(2000); // the full-size file settles a moment after the preview
        return Math.round((Date.now() - t0) / 1000);
      }
    }
    if (!busy && n <= before && Date.now() - t0 > 20000) {
      await checkLimit(page);
      if (Date.now() - t0 > 45000) {
        const said = (await page.locator('[data-message-author-role="assistant"]').last().innerText().catch(() => '')).trim();
        if (said) throw new Error(`no image came back; ChatGPT said: ${said.slice(0, 300)}`);
      }
    } else if (!(n > before)) await checkLimit(page);
  }
  throw new Error('no image after 6 minutes');
}

// The newest generated image as a file: the image's own bytes fetched in the page (same origin, signed-in),
// else the download button (and ~/Downloads if Playwright lost its copy).
async function save(page, dest) {
  const img = generated(page).last();
  let tmp;
  try {
    const { b64, type } = await img.evaluate(async (el) => {
      const r = await fetch(el.currentSrc || el.src, { credentials: 'include' });
      if (!r.ok) throw new Error(`image fetch ${r.status}`);
      const blob = await r.blob();
      const b64 = await new Promise((res, rej) => {
        const fr = new FileReader();
        fr.onload = () => res(String(fr.result).split(',')[1]);
        fr.onerror = rej;
        fr.readAsDataURL(blob);
      });
      return { b64, type: blob.type };
    });
    const ext = /png/.test(type) ? '.png' : /webp/.test(type) ? '.webp' : /jpe?g/.test(type) ? '.jpg' : '.img';
    tmp = path.join(os.tmpdir(), `chatgpt-seat-${Date.now()}${ext}`);
    fs.writeFileSync(tmp, Buffer.from(b64, 'base64'));
    const size = saveAs(tmp, dest);
    if (size.width >= 512) return size;
    throw new Error(`image fetched is only ${size.width}px`);
  } catch {
    // fall through to the download button
  } finally {
    if (tmp) fs.rmSync(tmp, { force: true });
  }
  await img.hover();
  let button = page.getByRole('button', { name: /^(Download|Save)( this)? image/i }).filter({ visible: true }).last();
  if (!(await button.count())) {
    await img.click(); // opens the viewer, which carries the download button
    button = page.getByRole('button', { name: /download|save/i }).filter({ visible: true }).first();
  }
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 90000 }), button.click()]);
  const file = await saveDownload(dl, 'chatgpt-seat');
  try {
    return saveAs(file, dest);
  } finally {
    fs.rmSync(file, { force: true });
    await page.keyboard.press('Escape').catch(() => {});
  }
}

const settleChatUrl = async (page) => {
  for (let i = 0; i < 20 && !/\/c\//.test(page.url()); i++) await wait(1000);
  return page.url();
};

async function runJob(page, job, dir) {
  const t0 = Date.now();
  const files = job.attach.map((f) => path.resolve(dir, home(f)));
  const missing = files.filter((f) => !fs.existsSync(f));
  if (missing.length) return { id: job.id, status: 'failed', error: `missing ${missing.map((f) => path.basename(f)).join(', ')}` };
  const dest = path.resolve(dir, home(job.save));
  let last;
  for (let attempt = 1; attempt <= 2; attempt++) {
    await open(page, APP);
    await checkLimit(page);
    await attach(page, files);
    const refs = files.length ? ` Use the ${files.length} attached image${files.length > 1 ? 's' : ''} as the references, in the order attached.` : '';
    const text = `Create an image, ${shapeWords(job.ratio) || 'any shape'}.${refs}\n\n${job.prompt}`;
    try {
      const seconds = await sendAndWait(page, text, 0);
      const chat = await settleChatUrl(page);
      const size = await save(page, dest);
      return { id: job.id, status: 'ok', file: dest, ...size, seconds, total: Math.round((Date.now() - t0) / 1000), attempt, chat };
    } catch (e) {
      if (e instanceof Limited) throw e;
      last = { id: job.id, status: 'failed', error: e.message.split('\n')[0], attempt, chat: page.url() };
      if (!/^no image came back/.test(e.message)) break; // a words-only answer gets one fresh try
    }
  }
  return last;
}

async function fixJob(page, job, dir, note, chat) {
  if (!chat) return { id: job.id, status: 'failed', error: 'no chat recorded for this job in runs.jsonl (pass --chat <url>)' };
  await open(page, chat);
  await checkLimit(page);
  await generated(page).first().waitFor({ timeout: 30000 });
  const before = await generated(page).count();
  const seconds = await sendAndWait(page, `Edit the last image: ${note}`, before);
  const file = path.resolve(dir, home(job.save));
  const size = await save(page, file);
  return { id: job.id, status: 'ok', fixed: note, file, ...size, seconds, chat: page.url() };
}

async function fetchJob(page, job, dir, chat) {
  if (!chat) return { id: job.id, status: 'failed', error: 'no chat recorded for this job in runs.jsonl (pass --chat <url>)' };
  await open(page, chat);
  await generated(page).first().waitFor({ timeout: 30000 });
  const file = path.resolve(dir, home(job.save));
  const size = await save(page, file);
  return { id: job.id, status: 'ok', fetched: true, file, ...size, chat: page.url() };
}

async function guarded(job, fn) {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof NeedsLogin) return { id: job.id, status: 'failed', error: 'needs login' };
    if (e instanceof Limited) return { id: job.id, status: 'limited', error: e.message, resetsAt: parseReset(e.message) };
    return { id: job.id, status: 'failed', error: e.message.split('\n')[0] };
  }
}

export default {
  id: 'chatgpt',
  kinds: ['image'],
  run: (page, job, ctx) => guarded(job, () => runJob(page, job, ctx.dir)),
  fix: (page, chat, note, job, ctx) => guarded(job, () => fixJob(page, job, ctx.dir, note, chat)),
  fetch: (page, chat, job, ctx) => guarded(job, () => fetchJob(page, job, ctx.dir, chat)),
};
