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

// ---------- codex-device ----------
const X = 'codex-device.js';
T('codex: live Cloudflare challenge snapshot -> your-turn, nothing typed', async (h) => {
  Object.assign(h, await load(X, fx('codex-challenge.html') + '<input name="user_code">', 'Just a moment...'));
  assert.deepEqual(await h.st(), { state: 'your-turn', detail: 'Complete the security check' });
  await h.step({ code: 'ICIA-GZGHB' });
  assert.equal(await h.page.inputValue('input[name=user_code]'), '');
});
T('codex (UNVERIFIED markup): code entry -> step fills ICIA-GZGHB and submits; no code = nothing typed', async (h) => {
  Object.assign(h, await load(X, `<form onsubmit="event.preventDefault();window.__sub=document.getElementById('c').value"><h1>Enter your code</h1><input id="c" name="user_code"><button type="submit">Continue</button></form>`));
  assert.deepEqual(await h.st(), { state: 'needs-input', detail: 'Enter the device code' });
  await h.step();
  assert.equal(await h.page.evaluate(() => window.__sub), undefined);
  await h.step({ code: 'iciagzghb' });
  assert.equal(await h.page.evaluate(() => window.__sub), 'ICIA-GZGHB');
});
T('codex (UNVERIFIED markup): sign-in / password / consent / done / error', async (h) => {
  Object.assign(h, await load(X, '<h1>Log in</h1><input type="email" name="email"><button>Continue</button>'));
  assert.equal((await h.st()).state, 'your-turn');
  await h.step({ code: 'ICIAGZGHB' });
  assert.equal(await h.page.inputValue('input[name=email]'), '');
  const re = async (html) => { await h.page.setContent(html); await h.page.evaluate(src(X)); return h.st(); };
  assert.match((await re('<input type="password">')).detail, /Sign in/);
  assert.equal((await re('<h1>Authorize Codex</h1><p>Codex wants access</p><button onclick="window.__ok=1">Continue</button>')).state, 'needs-input');
  await h.step();
  assert.equal(await h.page.evaluate(() => window.__ok), 1);
  assert.equal((await re('<h1>You\'re all set</h1><p>You may now close this window.</p>')).state, 'done');
  assert.equal((await re('<p>That code is invalid or has expired.</p><input name="user_code">')).state, 'error');
});

// ---------- agy-login ----------
const A = 'agy-login.js';
T('agy: signed-out Google identifier page -> your-turn, nothing typed', async (h) => {
  Object.assign(h, await load(A, fx('agy-signed-out.html')));
  assert.equal((await h.st()).state, 'your-turn');
  await h.step({ email: 'a@b.co' });
  assert.equal(await h.page.inputValue('#identifierId'), '');
});
T('agy (UNVERIFIED markup): password / 2FA / challenge -> your-turn; error; callback done', async (h) => {
  Object.assign(h, await load(A, '<p>x</p>'));
  const re = async (html, title = '') => { await h.page.setContent(`<title>${title}</title>` + html); await h.page.evaluate(src(A)); return h.st(); };
  assert.match((await re('<input type="password" name="Passwd">')).detail, /password/i);
  assert.match((await re('<h1>2-Step Verification</h1><input name="totpPin">')).detail, /2-step/i);
  assert.match((await re('<p>hi</p>', 'Just a moment...')).detail, /security/i);
  assert.equal((await re('<h1>Access blocked</h1><p>This app is blocked</p>')).state, 'error');
});
T('agy (UNVERIFIED): Google consent is not detected off-domain; about:blank stays loading/your-turn, never clicks', async (h) => {
  Object.assign(h, await load(A, '<h1>Antigravity wants to access your Google Account</h1><button onclick="window.__ok=1">Allow</button>'));
  await h.step();
  assert.equal(await h.page.evaluate(() => window.__ok), undefined);
});

// ---------- key pages ----------
const keyCases = [
  ['openrouter-key', 'sk-or-v1-' + 'a1b2c3d4'.repeat(8), 'Create key', 'openrouter-signed-out.html'],
  ['nvidia-key', 'nvapi-' + 'Ab1_'.repeat(15), 'Generate API Key', 'nvidia-signed-out.html'],
  ['aistudio-key', 'AIza' + 'SyAbCdEfGhIjKlMnOpQrStUvWxYz0123456'.slice(0, 35), 'Create API key', 'aistudio-signed-out.html'],
];
for (const [kid, fullKey, createLabel, signedOutFx] of keyCases) {
  const file = kid + '.js';
  T(`${kid}: live signed-out snapshot -> your-turn "Sign in (free)", nothing typed or clicked`, async (h) => {
    Object.assign(h, await load(file, fx(signedOutFx)));
    assert.deepEqual(await h.st(), { state: 'your-turn', detail: 'Sign in (free)' });
    await h.step();
    assert.equal(await h.page.evaluate(() => window.__clicked), undefined);
  });
  T(`${kid} (UNVERIFIED markup): key page -> needs-input; step creates; key shown -> done, detail 4 chars only; key() full`, async (h) => {
    Object.assign(h, await load(file, `<h1>API keys</h1><button onclick="window.__c=1;document.body.insertAdjacentHTML('beforeend','<div role=dialog><input value=my-key><button onclick=\\'window.__d=1;document.getElementById(&quot;k&quot;).hidden=false\\'>Create</button></div><code id=k hidden>${fullKey}</code>')">${createLabel}</button>`));
    assert.deepEqual(await h.st(), { state: 'needs-input', detail: 'Create key' });
    await h.step();
    assert.equal(await h.page.evaluate(() => window.__c), 1);
    assert.deepEqual(await h.st(), { state: 'needs-input', detail: 'Confirm the new key' });
    await h.page.evaluate(() => { window.__kunTask.step(); }); // within 5 s of the last click key differs ('confirm' vs 'create'): clicks Create
    assert.equal(await h.page.evaluate(() => window.__d), 1);
    const s = await h.st();
    assert.equal(s.state, 'done');
    assert.equal(s.detail, 'key:' + fullKey.slice(0, 4) + '…');
    assert.ok(!JSON.stringify(s).includes(fullKey));
    assert.equal(await h.page.evaluate(() => window.__kunTask.key()), fullKey);
  });
  T(`${kid} (UNVERIFIED markup): masked list key does not count; challenge -> your-turn; key() empty`, async (h) => {
    Object.assign(h, await load(file, `<h1>API keys</h1><table><tr><td>${fullKey.slice(0, 6)}...${fullKey.slice(-3)}</td></tr></table><button>${createLabel}</button>`));
    assert.equal((await h.st()).state, 'needs-input');
    assert.equal(await h.page.evaluate(() => window.__kunTask.key()), '');
    await h.page.setContent('<p>Verify you are human</p>');
    await h.page.evaluate(src(file));
    assert.equal((await h.st()).state, 'your-turn');
  });
}
T('only the key adapters export key()', async (h) => {
  for (const f of ['github-device.js', 'claude-login.js', 'codex-device.js', 'agy-login.js']) {
    Object.assign(h, await load(f, '<p>x</p>'));
    assert.equal(await h.page.evaluate(() => typeof window.__kunTask.key), 'undefined', f);
    await h.page.close();
  }
});

// ---------- chatgpt-config: projects (a mock ChatGPT; every selector is UNVERIFIED against the real site) ----------
const MOCK = `<!doctype html><title>ChatGPT</title><body>
<div data-testid="profile-button"></div><textarea id="prompt-textarea"></textarea>
<nav><button id="np" onclick="cd.hidden=false">New project</button><div id="list"></div></nav><main id="main"></main>
<div role="dialog" id="settings"><textarea placeholder="What traits should ChatGPT have?"></textarea><button onclick="window.__saved=1;this.disabled=true">Save</button><button onclick="settings.hidden=true">Cancel</button></div>
<div role="dialog" id="cd" hidden><h2>New project</h2><input placeholder="Project name"><button onclick="mk()">Create project</button></div>
<div role="dialog" id="pd" hidden><textarea></textarea><button onclick="sv()">Save</button><button onclick="pd.hidden=true">Cancel</button></div>
<script>
window.__store = {}; let cur = '';
function mk() { cur = cd.querySelector('input').value; cd.hidden = true; if (window.__noCreate) return;
  list.insertAdjacentHTML('beforeend', '<a href="/g/p/project">' + cur + '</a>'); history.pushState({}, '', '/g/p/project');
  main.innerHTML = '<h1>' + cur + '</h1><button onclick="op()">Add instructions</button>'; }
function op() { pd.querySelector('textarea').value = window.__store[cur] || ''; pd.hidden = false; }
function sv() { window.__store[cur] = pd.querySelector('textarea').value; pd.hidden = true; }
</script></body>`;
async function mockChat(h, extra = '') {
  h.page = await browser.newPage();
  await h.page.route('https://chatgpt.test/**', (r) => r.fulfill({ contentType: 'text/html', body: MOCK + extra }));
  await h.page.goto('https://chatgpt.test/');
  await h.page.evaluate(() => { let t = Date.now(); Date.now = () => (t += 6000); }); // step()'s 5 s double-click guard
  await h.page.evaluate(src('chatgpt-config.js'));
  return async (input, max = 80) => {
    let r;
    for (let i = 0; i < max; i++) { r = await h.page.evaluate((x) => window.__kunTask.step(x), input); if (r.state === 'done' || r.state === 'your-turn') break; }
    return r;
  };
}
const brief = { text: 'brief text kun:abcd1234', marker: 'kun:abcd1234' };
T('chatgpt-config: no projects in the input -> done, projects false (as before)', async (h) => {
  const run = await mockChat(h);
  const r = await run(brief);
  assert.equal(r.state, 'done');
  const d = JSON.parse(r.detail);
  assert.deepEqual([d.features.projects, d.applied.project, d.applied.instructions], [false, false, true]);
});
T('chatgpt-config: creates a missing project, sets its instructions, reads them back -> applied.project', async (h) => {
  const run = await mockChat(h);
  const projects = [{ name: 'databayt · alpha', text: 'alpha conventions\nline two' }, { name: 'databayt · beta', text: 'beta conventions' }];
  const r = await run({ ...brief, projects });
  assert.equal(r.state, 'done', r.detail);
  const d = JSON.parse(r.detail);
  assert.deepEqual([d.features.projects, d.applied.project], [true, true]);
  assert.deepEqual(await h.page.evaluate(() => window.__store), { 'databayt · alpha': 'alpha conventions\nline two', 'databayt · beta': 'beta conventions' });
});
T('chatgpt-config: a plan with no projects UI is reported false, not a failure', async (h) => {
  const run = await mockChat(h, '<script>document.getElementById("np").remove()</script>');
  const r = await run({ ...brief, projects: [{ name: 'databayt · alpha', text: 'x' }] });
  assert.equal(r.state, 'done');
  const d = JSON.parse(r.detail);
  assert.deepEqual([d.features.projects, d.applied.project, d.applied.instructions], [false, false, true]);
});
T('chatgpt-config: signed out stays your-turn with projects in the input', async (h) => {
  Object.assign(h, await load('chatgpt-config.js', '<a href="/auth/login">Log in</a>'));
  const r = await h.step({ ...brief, projects: [{ name: 'databayt · a', text: 'x' }] });
  assert.equal(r.state, 'your-turn');
});

// ---------- hermes-login ----------
T('hermes (UNVERIFIED markup): asks the person to sign in or approve, and never presses a button', async (h) => {
  Object.assign(h, await load('hermes-login.js', '<h1>Connect Hermes</h1><button onclick="window.__hit=1">Approve</button>'));
  assert.deepEqual(await h.st(), { state: 'your-turn', detail: 'Approve Hermes on the page' });
  await h.step({ code: 'ABCD-1234' });
  assert.equal(await h.page.evaluate(() => window.__hit), undefined);
});
T('hermes: a signed-out page asks for the sign-in, an old code is an error', async (h) => {
  Object.assign(h, await load('hermes-login.js', '<h1>Sign in to continue</h1>'));
  assert.equal((await h.st()).state, 'your-turn');
  await h.page.setContent('<p>This code has expired.</p>');
  await h.page.evaluate(src('hermes-login.js'));
  assert.equal((await h.st()).state, 'error');
});
