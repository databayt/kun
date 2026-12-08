// media-seats/gemini — the Gemini app (Nano Banana) as a render seat, in the signed-in vault Chrome.
// The per-job logic that used to live in scripts/gemini-web.mjs; that script is now a thin CLI over this.
// Contract: { id, kinds, run(page, job, ctx), fix(page, chat, note, job, ctx), fetch(page, chat, job, ctx) }
// ctx = { dir } (the pack folder). A result is { id, status: 'ok'|'failed'|'limited', file?, chat?, error?, resetsAt? }.
import fs from 'fs';
import path from 'path';
import { home, saveAs } from '../lib/media-pack.mjs';
import { wait, parseReset, saveDownload } from './common.mjs';

const APP = 'https://gemini.google.com/app';

export class Stop extends Error {} // the account or the plan says no: end the whole run

async function limitReached(page) {
  const text = await page.locator('body').innerText().catch(() => '');
  const m = text.match(/Limit reached[^\n]*/);
  if (m) throw new Stop(m[0].trim());
}

// Open the "Upload & tools" menu; it closes itself after each choice.
// (the phone layout has the same choices as tiles, "Files" for "Upload files")
async function menu(page) {
  await page.getByRole('button', { name: 'Upload & tools' }).click();
  await page.getByRole('menu', { name: 'Menu options' }).or(page.getByRole('button', { name: /^Files$/ })).first().waitFor({ timeout: 10000 });
}
// Gemini renders the menu twice (one copy hidden, 2026-12-01): only ever click the visible one.
const uploadItem = (page) => page.getByRole('menuitem', { name: /^Upload files/ }).or(page.getByRole('button', { name: /^Files$/ })).filter({ visible: true }).first();

async function attach(page, files) {
  for (const [i, file] of files.entries()) {
    let chooser;
    for (let tries = 1; !chooser; tries++) {
      // the picker sometimes fails to open on the first click; close the menu and try once more
      try {
        await menu(page);
        const picked = page.waitForEvent('filechooser', { timeout: 15000 });
        await uploadItem(page).click();
        // first upload on an account: "Creating content from images and files" asks for Agree once (2026-12-01)
        const agree = page.getByRole('button', { name: 'Agree', exact: true });
        if (await agree.waitFor({ timeout: 2500 }).then(() => true, () => false)) await agree.click();
        chooser = await picked;
      } catch (e) {
        if (tries >= 2) throw e;
        await page.keyboard.press('Escape');
        await wait(1500);
      }
    }
    await chooser.setFiles(file);
    // wait until this file has its chip and no image is still loading
    for (let t = 0; t < 120; t++) {
      const chips = await page.getByRole('button', { name: 'close attachment' }).count();
      const loading = await page.getByRole('progressbar', { name: 'Loading image' }).count();
      if (chips >= i + 1 && loading === 0) break;
      await wait(500);
    }
  }
}

async function imageMode(page, ratio) {
  const on = page.getByRole('button', { name: 'Deselect Images' });
  for (let tries = 0; tries < 2 && !(await on.count()); tries++) {
    await menu(page);
    const item = page.getByRole('menuitemcheckbox', { name: /Create image/ }).filter({ visible: true }).first();
    if (await item.isDisabled()) {
      await page.keyboard.press('Escape');
      await limitReached(page);
      throw new Stop('Create image is switched off for this account right now');
    }
    await item.click();
    await on.waitFor({ timeout: 5000 }).catch(() => {});
  }
  // without the image tool Gemini answers in words (it wrote a prompt for picture 08 once)
  if (!(await on.count())) throw new Error('could not switch on Create image');
  if (ratio) {
    const shape = page.getByRole('button', { name: /^Aspect ratio/ });
    await shape.waitFor({ timeout: 10000 });
    if (!(await shape.getAttribute('aria-label'))?.includes(ratio)) {
      await shape.click();
      await page.getByRole('menuitemradio', { name: ratio, exact: true }).click();
    }
  }
}

const downloadButtons = (page) => page.getByRole('button', { name: 'Download full size image' });

// Send, then wait for one more finished image than before.
async function sendAndWait(page, text, before) {
  const box = page.getByRole('textbox', { name: 'Enter a prompt for Gemini' });
  await box.fill(text);
  await box.press('Enter');
  const t0 = Date.now();
  while (Date.now() - t0 < 6 * 60 * 1000) {
    await wait(2000);
    const stop = await page.getByRole('button', { name: 'Stop response' }).count();
    const n = await downloadButtons(page).count();
    if (!stop && n > before && (await downloadButtons(page).last().isEnabled())) {
      await wait(3000); // the full-size file settles a moment after the button wakes
      return Math.round((Date.now() - t0) / 1000);
    }
    if (!stop && Date.now() - t0 > 30000 && n <= before) {
      await limitReached(page);
      const said = (await page.locator('message-content').last().innerText().catch(() => '')).trim();
      if (said) throw new Error(`no image came back; Gemini said: ${said.slice(0, 300)}`);
    }
  }
  throw new Error('no image after 6 minutes');
}

// Save the newest image's full-size download as the job's result. Over CDP, Playwright takes the browser's
// downloads into its own folder, so the file comes from the download event, not from ~/Downloads.
async function download(page, dest) {
  const [dl] = await Promise.all([
    page.waitForEvent('download', { timeout: 90000 }),
    downloadButtons(page).last().click(),
  ]);
  const tmp = await saveDownload(dl, 'gemini-web');
  const size = saveAs(tmp, dest);
  fs.rmSync(tmp, { force: true });
  return size;
}

async function open(page, url) {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  const box = page.getByRole('textbox', { name: 'Enter a prompt for Gemini' });
  // Google can close Gemini for an account: it then redirects to myaccount.google.com/restrictions. Stop, never retry.
  await Promise.race([box.waitFor({ timeout: 30000 }), page.waitForURL(/myaccount\.google\.com\/restrictions/, { timeout: 30000 })]).catch(() => {});
  if (/myaccount\.google\.com\/restrictions/.test(page.url())) throw new Stop('Google has restricted Gemini on this account (see myaccount.google.com, Review service restriction)');
  await box.waitFor({ timeout: 1000 });
}

async function runJob(page, job, dir) {
  const t0 = Date.now();
  const files = job.attach.map((f) => path.resolve(dir, home(f)));
  const missing = files.filter((f) => !fs.existsSync(f));
  if (missing.length) return { id: job.id, status: 'failed', error: `missing ${missing.map((f) => path.basename(f)).join(', ')}` };
  const dest = path.resolve(dir, home(job.save));
  let last;
  for (let attempt = 1; attempt <= 2; attempt++) {
    await open(page, APP);
    await limitReached(page);
    await attach(page, files);
    await imageMode(page, job.ratio);
    try {
      const seconds = await sendAndWait(page, job.prompt, 0);
      const size = await download(page, dest);
      return { id: job.id, status: 'ok', file: dest, ...size, seconds, total: Math.round((Date.now() - t0) / 1000), attempt, chat: page.url() };
    } catch (e) {
      if (e instanceof Stop) throw e;
      // keep the chat: the image may be there even when its download failed (--fetch)
      last = { id: job.id, status: 'failed', error: e.message.split('\n')[0], attempt, chat: page.url() };
      if (!/^no image came back/.test(e.message)) break; // a words-only answer gets one fresh try
    }
  }
  return last;
}

async function fixJob(page, job, dir, note, chat) {
  if (!chat) return { id: job.id, status: 'failed', error: 'no chat recorded for this job in runs.jsonl (pass --chat <url>)' };
  await open(page, chat);
  await limitReached(page);
  await downloadButtons(page).first().waitFor({ timeout: 30000 });
  const before = await downloadButtons(page).count();
  const seconds = await sendAndWait(page, note, before);
  const size = await download(page, path.resolve(dir, home(job.save)));
  return { id: job.id, status: 'ok', fixed: note, file: path.resolve(dir, home(job.save)), ...size, seconds, chat: page.url() };
}

async function fetchJob(page, job, dir, chat) {
  if (!chat) return { id: job.id, status: 'failed', error: 'no chat recorded for this job in runs.jsonl (pass --chat <url>)' };
  await open(page, chat);
  await downloadButtons(page).first().waitFor({ timeout: 30000 });
  const asked = await page.locator('body').innerText();
  const size = await download(page, path.resolve(dir, home(job.save)));
  // the chat's own prompt should be this job's; say so if it is not
  const mine = asked.includes(job.prompt.slice(0, 160)) || asked.includes(job.prompt.split('. ').slice(-6).join('. ').slice(0, 120));
  return { id: job.id, status: 'ok', fetched: true, promptMatches: mine, file: path.resolve(dir, home(job.save)), ...size, chat: page.url() };
}

// A Stop (the plan's limit, the tool switched off) becomes a 'limited' result with the reset time read from its line.
async function guarded(job, fn) {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof Stop) return { id: job.id, status: 'limited', error: e.message, resetsAt: parseReset(e.message) };
    return { id: job.id, status: 'failed', error: e.message.split('\n')[0] };
  }
}

export default {
  id: 'gemini',
  kinds: ['image'],
  run: (page, job, ctx) => guarded(job, () => runJob(page, job, ctx.dir)),
  fix: (page, chat, note, job, ctx) => guarded(job, () => fixJob(page, job, ctx.dir, note, chat)),
  fetch: (page, chat, job, ctx) => guarded(job, () => fetchJob(page, job, ctx.dir, chat)),
};
