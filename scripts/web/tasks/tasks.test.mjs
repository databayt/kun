// Task adapters run in a real headless Chromium (playwright-core is a dependency; no jsdom/happy-dom here).
// Skips with a message when no Chromium can be launched. Fixtures marked UNVERIFIED are hand-written (see README).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const src = (n) => readFileSync(join(here, n), 'utf8');
const fx = (n) => readFileSync(join(here, 'fixtures', n), 'utf8');

let browser, skip = '';
before(async () => {
  try {
    const { chromium } = await import('playwright-core');
    const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
    try { browser = await chromium.launch(); } catch { browser = await chromium.launch({ executablePath: existsSync(chrome) ? chrome : undefined }); }
  } catch (e) { skip = 'no Chromium available: ' + String(e.message).split('\n')[0]; }
});
after(async () => { if (browser) await browser.close(); });

async function load(adapter, html, title = '') {
  const page = await browser.newPage();
  await page.setContent(`<!doctype html><html><head><title>${title}</title></head><body>${html}</body></html>`);
  await page.evaluate(src(adapter));
  await page.evaluate(src(adapter)); // idempotent: a second injection must not break anything
  const st = async () => page.evaluate(() => window.__kunTask.state());
  const step = async (i) => page.evaluate((x) => window.__kunTask.step(x), i);
  return { page, st, step };
}
const T = (name, fn) => test(name, async (t) => { if (skip) return t.skip(skip); const h = {}; try { await fn(h); } finally { if (h.page) await h.page.close(); } });

// ---------- github-device ----------
const G = 'github-device.js';
const gh = async (html, title) => load(G, html, title);

T('github: live signed-out snapshot -> your-turn, never fills the password', async (h) => {
  Object.assign(h, await gh(fx('github-signed-out.html')));
  assert.deepEqual(await h.st(), { state: 'your-turn', detail: 'Sign in to GitHub (or create a free account)' });
  await h.step({ code: 'ABCD-1234' });
  assert.equal(await h.page.inputValue('#password'), '');
  assert.equal(await h.page.inputValue('#login_field'), '');
});
T('github: id is set', async (h) => { Object.assign(h, await gh('<p>x</p>')); assert.equal(await h.page.evaluate(() => window.__kunTask.id), 'github-device'); });

const single = `<form action="/login/device/confirm" onsubmit="event.preventDefault();window.__sub=document.getElementById('user-code').value;return false">
  <h1>Device Activation</h1><label for="user-code">Code</label><input id="user-code" name="user_code" maxlength="9" type="text"><button type="submit">Continue</button></form>`;
T('github (UNVERIFIED markup): single input -> needs-input, step fills XXXX-XXXX and submits', async (h) => {
  Object.assign(h, await gh(single));
  assert.equal((await h.st()).state, 'needs-input');
  assert.equal((await h.step()).state, 'needs-input'); // no code yet: nothing typed
  assert.equal(await h.page.evaluate(() => window.__sub), undefined);
  await h.step({ code: 'abcd1234' });
  assert.equal(await h.page.evaluate(() => window.__sub), 'ABCD-1234');
  await h.step({ code: 'abcd1234' }); // idempotent within 5 s: no second submit
});
const boxes = `<form action="/login/device/confirm" onsubmit="event.preventDefault();window.__sub=[...document.querySelectorAll('input[id^=user-code-]')].map(i=>i.value).join('');return false">
  ${[0,1,2,3,4,5,6,7].map((i) => `<input id="user-code-${i}" name="user-code-${i}" maxlength="1" type="text">`).join('')}<button type="submit">Continue</button></form>`;
T('github (UNVERIFIED markup): eight boxes -> one character each, submits', async (h) => {
  Object.assign(h, await gh(boxes));
  assert.equal((await h.st()).state, 'needs-input');
  await h.step({ code: 'WXYZ-5678' });
  assert.equal(await h.page.evaluate(() => window.__sub), 'WXYZ5678');
});
T('github (UNVERIFIED markup): CAPTCHA -> your-turn and no submit', async (h) => {
  Object.assign(h, await gh(single + '<iframe src="https://github.com/captcha/arkose"></iframe>'));
  assert.equal((await h.st()).state, 'your-turn');
  await h.step({ code: 'ABCD1234' });
  assert.equal(await h.page.evaluate(() => window.__sub), undefined);
});
T('github (UNVERIFIED markup): authorize page -> needs-input, step clicks Authorize', async (h) => {
  Object.assign(h, await gh(`<h1>Authorize GitHub CLI</h1><form onsubmit="event.preventDefault();window.__auth=1"><button type="submit" name="authorize" value="1">Authorize github</button><button type="submit" name="authorize" value="0">Cancel</button></form>`));
  assert.deepEqual(await h.st(), { state: 'needs-input', detail: 'Authorize' });
  await h.step();
  assert.equal(await h.page.evaluate(() => window.__auth), 1);
});
T('github (UNVERIFIED markup): success -> done', async (h) => {
  Object.assign(h, await gh('<h1>Congratulations, you\'re all set!</h1><p>Your device is now connected.</p>'));
  assert.equal((await h.st()).state, 'done');
});
T('github (UNVERIFIED markup): invalid / expired code -> error', async (h) => {
  Object.assign(h, await gh('<div role="alert">The code you entered is invalid or has expired.</div>' + single));
  assert.equal((await h.st()).state, 'error');
});
T('github (UNVERIFIED markup): 2FA, email verification, sudo -> your-turn', async (h) => {
  Object.assign(h, await gh('<h1>Two-factor authentication</h1><p>Authentication code</p><input id="app_totp" autocomplete="one-time-code">'));
  assert.equal((await h.st()).state, 'your-turn');
  await h.page.setContent('<h1>Device verification</h1><p>We sent a verification code to your email.</p>');
  await h.page.evaluate(src(G));
  assert.equal((await h.st()).state, 'your-turn');
  await h.page.setContent('<h1>Confirm access</h1><p>Confirm your password to continue</p><input type="password">');
  await h.page.evaluate(src(G));
  assert.match((await h.st()).detail, /password/i);
});

// ---------- claude-login ----------
const C = 'claude-login.js';
T('claude: signed-out email entry (UNVERIFIED markup) -> your-turn; step({email}) fills + continues', async (h) => {
  const html = fx('claude-signed-out.html').replace('<form>', `<form onsubmit="event.preventDefault();window.__sub=document.getElementById('email').value">`);
  Object.assign(h, await load(C, html));
  assert.equal((await h.st()).state, 'your-turn');
  await h.step(); // no email given: nothing happens
  assert.equal(await h.page.evaluate(() => window.__sub), undefined);
  await h.step({ email: 'a@b.co' });
  assert.equal(await h.page.evaluate(() => window.__sub), 'a@b.co');
});
T('claude (UNVERIFIED markup): Cloudflare challenge / email code -> your-turn, email never submitted', async (h) => {
  Object.assign(h, await load(C, '<input type="email" id="email"><button>Continue</button>', 'Just a moment...'));
  assert.equal((await h.st()).state, 'your-turn');
  await h.step({ email: 'a@b.co' });
  assert.equal(await h.page.inputValue('#email'), '');
  await h.page.setContent('<h1>Check your email</h1><p>Enter the verification code we sent.</p><input autocomplete="one-time-code">');
  await h.page.evaluate(src(C));
  assert.match((await h.st()).detail, /emailed/);
});
T('claude (UNVERIFIED markup): consent -> needs-input, step clicks Authorize', async (h) => {
  Object.assign(h, await load(C, '<h1>Claude Code would like to access your account</h1><button onclick="window.__ok=1">Authorize</button><button>Cancel</button>'));
  assert.equal((await h.st()).state, 'needs-input');
  await h.step();
  assert.equal(await h.page.evaluate(() => window.__ok), 1);
});
T('claude (UNVERIFIED markup): shown code -> done with code:<value>', async (h) => {
  Object.assign(h, await load(C, '<h1>Authentication Code</h1><p>Paste this code into Claude Code:</p><code>abcDEF123_ghiJKL456-mnoPQR789</code>'));
  assert.deepEqual(await h.st(), { state: 'done', detail: 'code:abcDEF123_ghiJKL456-mnoPQR789' });
});
T('claude (UNVERIFIED markup): "you can close this window" -> done', async (h) => {
  Object.assign(h, await load(C, '<p>You\'re logged in. You can close this window.</p>'));
  assert.equal((await h.st()).state, 'done');
});
