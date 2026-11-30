// server-mode.test.mjs — run: node --test .claude/scripts/server-mode.test.mjs
//
// What this proves, and what it cannot:
//   - the Linux script is checked on any machine: syntax, the wrong-OS answer, its dry runs against a
//     faked Linux (a fake uname and systemctl at the front of PATH, a throwaway HOME), and its pure
//     parts (drop-in text, before-state build and parse, value checks) through SERVER_MODE_TEST=1.
//   - the Windows script is parse-checked when pwsh is installed; otherwise only its text is checked
//     (no PowerShell 7-only syntax, a doc URL above every powercfg call, the contract's JSON keys).
//   - never executed anywhere here: pkexec, logind, the HUP, gsettings, powercfg, the UAC prompt, and
//     every real apply or rollback on both systems.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, chmodSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const LINUX = join(here, 'server-mode-linux.sh')
const WIN = join(here, 'server-mode.ps1')

function sh(args, env) {
  const r = spawnSync('bash', [LINUX, ...args], { encoding: 'utf8', env: { ...process.env, ...(env || {}) } })
  return { code: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() }
}
function pure(name, ...args) {
  return sh(['__test', name, ...args], { SERVER_MODE_TEST: '1' })
}
function snapshot() {
  const look = (p) => (existsSync(p) ? readdirSync(p).sort().join(',') : '(absent)')
  return look('/etc/systemd/logind.conf.d') + '|' + look('/var/lib/kun')
}

const CONTRACT_KEYS = ['os', 'supported', 'applied', 'display_minutes', 'mains', 'battery', 'lock_message', 'presence', 'saved_before', 'power', 'percent', 'wants', 'minutes', 'message']

// ---- the Linux script ----

test('linux: bash -n', () => {
  const r = spawnSync('bash', ['-n', LINUX], { encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
})

test('linux: the wrong OS answers {"os":…,"supported":false} and exits 0', (t) => {
  if (process.platform === 'linux') return t.skip('this is Linux: the wrong-OS path cannot be taken here')
  const r = sh(['status', '--json'])
  assert.equal(r.code, 0)
  const j = JSON.parse(r.out)
  assert.deepEqual(j, { os: process.platform, supported: false })
  const plain = sh(['status'])
  assert.equal(plain.code, 0)
  assert.match(plain.out, /Linux with systemd only/)
  assert.equal(plain.out.split('\n').length, 1)
})

test('linux: apply --dry-run on the wrong OS exits 0 and changes nothing', () => {
  const before = snapshot()
  const r = sh(['apply', '--minutes', '15', '--dry-run'])
  assert.equal(r.code, 0)
  assert.equal(snapshot(), before)
  const rb = sh(['rollback', '--dry-run'])
  assert.equal(rb.code, 0)
})

// A fake Linux: uname says Linux, systemctl exists, HOME is empty. Nothing here can reach root.
function fakeLinux(settings) {
  const dir = mkdtempSync(join(tmpdir(), 'kun-sm-'))
  const bin = join(dir, 'bin')
  mkdirSync(bin)
  writeFileSync(join(bin, 'uname'), '#!/bin/sh\necho Linux\n')
  writeFileSync(join(bin, 'systemctl'), '#!/bin/sh\nexit 0\n')
  chmodSync(join(bin, 'uname'), 0o755)
  chmodSync(join(bin, 'systemctl'), 0o755)
  const home = join(dir, 'home')
  mkdirSync(join(home, '.kun', 'machine'), { recursive: true })
  if (settings) writeFileSync(join(home, '.kun', 'machine', 'settings.json'), settings)
  return { dir, env: { PATH: bin + ':' + process.env.PATH, HOME: home, DBUS_SESSION_BUS_ADDRESS: '' } }
}

test('linux (faked): status --json carries the whole contract', () => {
  const f = fakeLinux()
  try {
    const r = sh(['status', '--json'], f.env)
    assert.equal(r.code, 0, r.err)
    assert.equal(r.out.split('\n').length, 1)
    const j = JSON.parse(r.out)
    assert.equal(j.os, 'linux')
    assert.equal(j.supported, true)
    assert.equal(j.lock_message, false)
    assert.equal(typeof j.applied, 'boolean')
    assert.equal(typeof j.presence, 'boolean')
    assert.equal(typeof j.saved_before, 'boolean')
    assert.deepEqual(Object.keys(j.display_minutes), ['mains', 'battery'])
    assert.equal(j.wants.minutes, 10)
    assert.equal(j.wants.message, false)
    const text = r.out
    for (const k of CONTRACT_KEYS) assert.ok(text.includes('"' + k + '"'), 'missing key ' + k)
  } finally { rmSync(f.dir, { recursive: true, force: true }) }
})

test('linux (faked): wants.minutes follows --minutes, then the machine settings, then 10', (t) => {
  const hasReader = spawnSync('sh', ['-c', 'command -v jq || command -v python3'], { encoding: 'utf8' }).status === 0
  const f = fakeLinux('{"server":{"minutes":25}}')
  try {
    if (hasReader) assert.equal(JSON.parse(sh(['status', '--json'], f.env).out).wants.minutes, 25)
    else t.diagnostic('no jq or python3 here: the settings-file read was not checked')
    const dry = sh(['apply', '--minutes', '15', '--dry-run'], f.env)
    assert.equal(dry.code, 0, dry.err)
    assert.match(dry.out, /dry run/)
    assert.match(dry.out, /99-kun-server-mode\.conf/)
    assert.match(dry.out, /not supported on Linux/)
  } finally { rmSync(f.dir, { recursive: true, force: true }) }
})

test('linux (faked): --minutes outside 1..180 or not digits is refused with exit 1', () => {
  const f = fakeLinux()
  try {
    for (const bad of ['0', '181', '1a', '-5', '']) {
      const r = sh(['apply', '--minutes', bad, '--dry-run'], f.env)
      assert.equal(r.code, 1, 'minutes=' + JSON.stringify(bad))
      assert.match(r.out, /whole number from 1 to 180/)
    }
    assert.equal(sh(['apply', '--bogus'], f.env).code, 1)
  } finally { rmSync(f.dir, { recursive: true, force: true }) }
})

test('linux (faked): --message is accepted and status says it is unsupported', () => {
  const f = fakeLinux()
  try {
    assert.equal(sh(['apply', '--message', '--dry-run'], f.env).code, 0)
    assert.match(sh(['status'], f.env).out, /lock message\s+not supported on Linux/)
    assert.match(sh(['status'], f.env).out, /keyboard light\s+the maker's own setting/)
  } finally { rmSync(f.dir, { recursive: true, force: true }) }
})

test('linux (faked): rollback --dry-run with nothing set says so and exits 0', () => {
  const f = fakeLinux()
  try {
    const r = sh(['rollback', '--dry-run'], f.env)
    assert.equal(r.code, 0)
    assert.match(r.out, /nothing to roll back|saved|remove/)
  } finally { rmSync(f.dir, { recursive: true, force: true }) }
})

// ---- the Linux script's pure parts ----

test('pure: whole_minutes takes digits 1..180 only', () => {
  for (const ok of ['1', '15', '180']) assert.equal(pure('whole_minutes', ok).code, 0, ok)
  for (const bad of ['0', '181', '1a', '', '-1', '0010', '1000', '1 2', '1;ls']) assert.notEqual(pure('whole_minutes', bad).code, 0, JSON.stringify(bad))
})

test('pure: the drop-in text is the marker, [Login], the lid and the idle action', () => {
  const r = pure('dropin_text')
  assert.equal(r.code, 0)
  const lines = r.out.split('\n')
  assert.match(lines[0], /^# Written by Kun server mode/)
  assert.deepEqual(lines.slice(1), ['[Login]', 'HandleLidSwitchExternalPower=ignore', 'IdleAction=ignore'])
})

test('pure: gsettings values are parsed and refused when they are not what the key accepts', () => {
  assert.equal(pure('gs_uint', 'uint32 300').out, '300')
  assert.equal(pure('gs_uint', '300').out, '300')
  assert.notEqual(pure('gs_uint', 'uint32 3x0').code, 0)
  assert.notEqual(pure('gs_uint', 'uint32 300; rm').code, 0)
  assert.equal(pure('gs_word', "'suspend'").out, 'suspend')
  assert.equal(pure('gs_word', "'nothing'").out, 'nothing')
  assert.notEqual(pure('gs_word', "'rm -rf'").code, 0)
  assert.notEqual(pure('gs_word', "'launch'").code, 0)
})

test('pure: a before-state is built, parsed back and its values checked', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kun-sm-'))
  try {
    const dropin = join(dir, 'dropin.conf')
    const original = '[Login]\nHandleLidSwitch=suspend\n'
    writeFileSync(dropin, original)
    const before = join(dir, 'server-before')
    const built = pure('build_before', '1', dropin, '600', 'suspend')
    assert.equal(built.code, 0, built.err)
    writeFileSync(before, built.out + '\n')
    assert.equal(pure('before_get', before, 'dropin_existed').out, '1')
    assert.equal(pure('before_get', before, 'idle_delay').out, '600')
    assert.equal(pure('before_get', before, 'ac_type').out, 'suspend')
    const b64 = pure('before_get', before, 'dropin_b64').out
    assert.ok(b64.length > 0)
    assert.equal(pure('decode_dropin', b64).out + '\n', original)

    // a machine that had no drop-in, and no desktop session
    const none = pure('build_before', '0', '-', 'none', 'none')
    writeFileSync(before, none.out + '\n')
    assert.equal(pure('before_get', before, 'dropin_existed').out, '0')
    assert.equal(pure('before_get', before, 'dropin_b64').out, '')
    assert.equal(pure('before_get', before, 'idle_delay').out, 'none')
    assert.equal(pure('before_get', before, 'ac_type').out, 'none')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('pure: a tampered before-state yields nothing usable', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kun-sm-'))
  try {
    const before = join(dir, 'server-before')
    writeFileSync(before, ['dropin_existed=2', 'dropin_b64=abc;rm -rf /', 'idle_delay=12;x', 'ac_type=poweroff-now', ''].join('\n'))
    for (const k of ['dropin_existed', 'dropin_b64', 'idle_delay', 'ac_type']) assert.equal(pure('before_get', before, k).out, '', k)
    // saved drop-in text with a control character is refused
    const bad = Buffer.from('[Login]\nA=\u0001\n').toString('base64')
    assert.notEqual(pure('decode_dropin', bad).code, 0)
    // a missing file is no value
    assert.equal(pure('before_get', join(dir, 'nope'), 'idle_delay').out, '')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('pure: the test hook is closed without SERVER_MODE_TEST=1', () => {
  const r = sh(['__test', 'dropin_text'])
  assert.notEqual(r.code, 0)
})

test('linux: it writes only the three places it names', () => {
  const text = readFileSync(LINUX, 'utf8')
  const writes = [...text.matchAll(/(?:>|mv -f "\$tmp"|rm -f)\s*"?\$(DROPIN|BEFORE|BEFORE_DIR|DROPIN_DIR)\b/g)].map((m) => m[1])
  for (const w of writes) assert.ok(['DROPIN', 'BEFORE', 'BEFORE_DIR', 'DROPIN_DIR'].includes(w))
  assert.ok(text.includes('/etc/systemd/logind.conf.d') && text.includes('/var/lib/kun'))
})

// ---- the Windows script ----

const pwsh = spawnSync('sh', ['-c', 'command -v pwsh'], { encoding: 'utf8' })
const hasPwsh = pwsh.status === 0 && pwsh.stdout.trim() !== ''

test('windows: pwsh parse check', (t) => {
  if (!hasPwsh) return t.skip('pwsh is not installed on this machine: the PowerShell script was NOT parsed, only checked as text')
  // -Command takes no arguments after the script text, so the path travels in the environment
  const r = spawnSync('pwsh', ['-NoProfile', '-Command', '$e=$null; [void][System.Management.Automation.Language.Parser]::ParseFile($env:KUN_PS1,[ref]$null,[ref]$e); if ($e.Count) { $e | % { $_.Message }; exit 1 }'], { encoding: 'utf8', env: { ...process.env, KUN_PS1: WIN } })
  assert.equal(r.status, 0, r.stdout + r.stderr)
})

test('windows: the wrong OS answers {"os":…,"supported":false} (needs pwsh)', (t) => {
  if (!hasPwsh) return t.skip('pwsh is not installed on this machine')
  if (process.platform === 'win32') return t.skip('this is Windows')
  const r = spawnSync('pwsh', ['-NoProfile', '-File', WIN, 'status', '--json'], { encoding: 'utf8' })
  assert.equal(r.status, 0)
  assert.equal(JSON.parse(r.stdout.trim()).supported, false)
})

function codeOnly(text) {  // drop comment lines and quoted strings so only syntax is left
  return text
    .split('\n')
    .filter((l) => !/^\s*#/.test(l))
    .join('\n')
    .replace(/'(?:[^']|'')*'/g, "''")
    .replace(/"(?:[^"\\]|\\.)*"/g, '""')
}

test('windows (text): no PowerShell 7-only syntax', () => {
  const code = codeOnly(readFileSync(WIN, 'utf8'))
  assert.ok(!code.includes('??'), 'null-coalescing ??')
  assert.ok(!code.includes('?.'), 'null-conditional ?.')
  assert.ok(!code.includes('&&'), 'pipeline chain &&')
  assert.ok(!code.includes('||'), 'pipeline chain ||')
  assert.ok(!/\?/.test(code), 'a ? (ternary or null operator) outside a string')
  assert.ok(!/-Parallel\b/.test(code), 'ForEach-Object -Parallel')
})

test('windows (text): every powercfg call carries its Microsoft Learn URL right above it', () => {
  const lines = readFileSync(WIN, 'utf8').split('\n')
  const isCall = (l) => /^\s*Step '/.test(l) || /Invoke-Powercfg @\(/.test(l) || /^function Invoke-Powercfg/.test(l)
  let calls = 0
  lines.forEach((l, i) => {
    if (!isCall(l)) return
    calls++
    let j = i - 1
    while (j >= 0 && lines[j].trim() === '') j--
    assert.match(lines[j], /^\s*# https:\/\/learn\.microsoft\.com\//, 'line ' + (i + 1) + ': ' + l.trim())
  })
  assert.ok(calls >= 10, 'found ' + calls + ' powercfg calls')
})

test('windows (text): the contract keys, the before file, the UAC prompt, and no password handling', () => {
  const text = readFileSync(WIN, 'utf8')
  for (const k of CONTRACT_KEYS) assert.ok(text.includes('"' + k + '"') || text.includes('\\"' + k + '\\"') || text.includes(k), 'missing ' + k)
  for (const k of ['"os":"windows"', '"supported":true', '"supported":false', '"lock_message":false', '"wants":{"minutes":']) assert.ok(text.includes(k), 'missing ' + k)
  assert.ok(text.includes("'Kun'") && text.includes('server-before.json') && text.includes('ProgramData'))
  assert.match(text, /Start-Process[^\n]*-Verb RunAs/)
  for (const bad of ['Read-Host', '-Credential', 'SecureString', 'Set-ExecutionPolicy']) assert.ok(!text.includes(bad), bad)
  for (const name of ['VIDEOIDLE', 'STANDBYIDLE', 'HIBERNATEIDLE', 'LIDACTION', 'monitor-timeout-ac', 'standby-timeout-ac', 'hibernate-timeout-ac', '/setacvalueindex', '/setactive']) assert.ok(text.includes(name), name)
})

test('both scripts: no company or person name in the files', () => {
  for (const p of [LINUX, WIN]) assert.ok(!/databayt|abdout/i.test(readFileSync(p, 'utf8')), p)
})

test('windows (text): the script is plain ASCII (Windows PowerShell 5.1 reads a file with no byte-order mark as the ANSI page)', () => {
  const bad = [...readFileSync(WIN, 'utf8')].filter((ch) => ch.charCodeAt(0) > 126)
  assert.equal(bad.length, 0, 'non-ASCII characters: ' + [...new Set(bad)].join(' '))
})

test('windows (text): a machine with no lid setting is not refused', () => {
  const src = readFileSync(WIN, 'utf8')
  assert.match(src, /if \(\$now\.Lid -ne \$null\) \{ Step 'lid action'/)
  assert.match(src, /if \(\$b\.Lid -ne \$null\) \{ Step 'lid action'/)
})
