#!/usr/bin/env node
// keychain.mjs — cross-platform secret store. Zero deps. Values go in on stdin, never argv.
//
//   printf %s "$V" | node keychain.mjs set NAME      store NAME (stdin)
//   node keychain.mjs has NAME                       exit 0/1, prints nothing
//   node keychain.mjs env A,B [--ref svc/acct=ENV] -- cmd args   run cmd with secrets injected
//   node keychain.mjs list                           names only
//   node keychain.mjs export [NAME...]               "export NAME='value'" lines, for eval
//   node keychain.mjs delete NAME
//
// service = --service X | entity.keychainService | entity.slug | "kun"
// entity  = KUN_ENTITY || ~/.claude/state/entity.json
// Backends: darwin /usr/bin/security (-i), win32 PowerShell CredRead/CredWrite, linux secret-tool.

import { spawnSync } from "node:child_process";
import { readFileSync, readSync } from "node:fs";
import { homedir, platform } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const SEC = "/usr/bin/security";

// ── pure helpers ───────────────────────────────────────────────
export function parseArgs(argv) {
  const a = { cmd: null, names: [], service: null, refs: [], rest: [], json: false };
  const dd = argv.indexOf("--");
  const head = dd === -1 ? argv : argv.slice(0, dd);
  if (dd !== -1) a.rest = argv.slice(dd + 1);
  for (let i = 0; i < head.length; i++) {
    const t = head[i];
    const val = () => (t.includes("=") && t.startsWith("--") && !t.startsWith("--ref") ? t.slice(t.indexOf("=") + 1) : head[++i]);
    if (t === "--json") a.json = true;
    else if (t === "--service" || t.startsWith("--service=")) a.service = val();
    else if (t === "--ref") a.refs.push(head[++i]);
    else if (!a.cmd) a.cmd = t;
    else a.names.push(...t.split(",").filter(Boolean));
  }
  return a;
}

export function resolveService(args, entity = {}) {
  return args.service || entity.keychainService || entity.slug || "kun";
}

// "svc/acct=ENV" -> { service, account, env }; account may contain "/" or "@".
export function parseRef(ref) {
  const eq = ref.lastIndexOf("=");
  const left = eq === -1 ? ref : ref.slice(0, eq);
  const slash = left.indexOf("/");
  if (slash < 1) throw new Error(`bad --ref "${ref}" (want svc/acct=ENV)`);
  const account = left.slice(slash + 1);
  return { service: left.slice(0, slash), account, env: eq === -1 ? account : ref.slice(eq + 1) };
}

// Same escaping as credentials.sh store_key(): backslash, then double quote.
export function escapeForSecurityI(v) {
  return String(v).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

export function shellQuote(v) {
  return "'" + String(v).replace(/'/g, `'\\''`) + "'";
}

const psq = (s) => "'" + String(s).replace(/'/g, "''") + "'";

// PowerShell script for one op; the value (set) is read from stdin, never embedded.
export function buildWinScript(op, target) {
  const cs = `using System; using System.Runtime.InteropServices;
public class KC {
 [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] public struct CRED { public int Flags; public int Type; public string TargetName; public string Comment; public long LastWritten; public int CredentialBlobSize; public IntPtr CredentialBlob; public int Persist; public int AttributeCount; public IntPtr Attributes; public string TargetAlias; public string UserName; }
 [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool CredRead(string t, int type, int f, out IntPtr p);
 [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool CredWrite(ref CRED c, int f);
 [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool CredDelete(string t, int type, int f);
 [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool CredEnumerate(string filter, int f, out int count, out IntPtr p);
 [DllImport("advapi32.dll")] static extern void CredFree(IntPtr p);
 public static string Read(string t) { IntPtr p; if (!CredRead(t, 1, 0, out p)) return null; CRED c = (CRED)Marshal.PtrToStructure(p, typeof(CRED)); string s = Marshal.PtrToStringUni(c.CredentialBlob, c.CredentialBlobSize / 2); CredFree(p); return s; }
 public static bool Write(string t, string v) { CRED c = new CRED(); c.Type = 1; c.TargetName = t; c.UserName = "kun"; c.Persist = 2; c.CredentialBlobSize = v.Length * 2; c.CredentialBlob = Marshal.StringToCoTaskMemUni(v); bool ok = CredWrite(ref c, 0); Marshal.FreeCoTaskMem(c.CredentialBlob); return ok; }
 public static bool Delete(string t) { return CredDelete(t, 1, 0); }
 public static string[] List(string filter) { int n; IntPtr p; if (!CredEnumerate(filter, 0, out n, out p)) return new string[0]; string[] r = new string[n]; for (int i = 0; i < n; i++) { IntPtr q = Marshal.ReadIntPtr(p, i * IntPtr.Size); r[i] = ((CRED)Marshal.PtrToStructure(q, typeof(CRED))).TargetName; } CredFree(p); return r; }
}`;
  const t = psq(target);
  const body = {
    read: `$v=[KC]::Read(${t}); if ($v -eq $null) { exit 1 }; [Console]::Out.Write($v)`,
    has: `if ([KC]::Read(${t}) -eq $null) { exit 1 }`,
    write: `$v=[Console]::In.ReadToEnd(); if (-not [KC]::Write(${t}, $v)) { exit 1 }`,
    delete: `if (-not [KC]::Delete(${t})) { exit 1 }`,
    list: `[KC]::List(${t}) | ForEach-Object { $_ }`,
  }[op];
  if (!body) throw new Error(`unknown win op ${op}`);
  return `$ErrorActionPreference='Stop'\nAdd-Type -TypeDefinition @'\n${cs}\n'@\n${body}\n`;
}

// Names (acct values) of every item whose svce == service in a `security dump-keychain` text.
export function parseDump(text, service) {
  const names = new Set();
  const svc = `"svce"<blob>="${service}"`;
  for (const block of text.split(/^keychain:/m)) {
    if (!block.includes(svc)) continue;
    const m = block.match(/"acct"<blob>="([^"]*)"/);
    if (m) names.add(m[1]);
  }
  return [...names].sort();
}

// ── backends ───────────────────────────────────────────────────
const run = (cmd, args, input) => spawnSync(cmd, args, { encoding: "utf8", input, stdio: ["pipe", "pipe", "ignore"] });
const ps = (op, target, input) => run("powershell", ["-NoProfile", "-NonInteractive", "-Command", buildWinScript(op, target)], input);
const trimNl = (s) => s.replace(/\r?\n$/, "");

const backends = {
  darwin: {
    get: (s, n) => { const r = run(SEC, ["find-generic-password", "-s", s, "-a", n, "-w"]); return r.status === 0 ? trimNl(r.stdout) : null; },
    has: (s, n) => run(SEC, ["find-generic-password", "-s", s, "-a", n]).status === 0,
    set: (s, n, v) => {
      if (/[\r\n]/.test(v)) throw new Error("value contains a newline; security -i cannot take it");
      run(SEC, ["-i"], `add-generic-password -s "${escapeForSecurityI(s)}" -a "${escapeForSecurityI(n)}" -w "${escapeForSecurityI(v)}" -U\n`);
      return backends.darwin.has(s, n);
    },
    del: (s, n) => run(SEC, ["delete-generic-password", "-s", s, "-a", n]).status === 0,
    list: (s) => parseDump(run(SEC, ["dump-keychain"]).stdout || "", s),
  },
  win32: {
    get: (s, n) => { const r = ps("read", `${s}/${n}`); return r.status === 0 ? r.stdout : null; },
    has: (s, n) => ps("has", `${s}/${n}`).status === 0,
    set: (s, n, v) => ps("write", `${s}/${n}`, v).status === 0,
    del: (s, n) => ps("delete", `${s}/${n}`).status === 0,
    list: (s) => (ps("list", `${s}/*`).stdout || "").split(/\r?\n/).filter(Boolean).map((t) => t.slice(s.length + 1)).sort(),
  },
  linux: {
    get: (s, n) => { const r = run("secret-tool", ["lookup", "service", s, "account", n]); return r.status === 0 ? r.stdout : null; },
    has: (s, n) => run("secret-tool", ["lookup", "service", s, "account", n]).status === 0,
    set: (s, n, v) => run("secret-tool", ["store", "--label", `${s}/${n}`, "service", s, "account", n], v).status === 0,
    del: (s, n) => run("secret-tool", ["clear", "service", s, "account", n]).status === 0,
    list: (s) => [...(run("secret-tool", ["search", "--all", "service", s]).stdout || "").matchAll(/^attribute\.account = (.*)$/gm)].map((m) => m[1]).sort(),
  },
};
const backend = () => backends[platform()] || backends.linux;

// Presence only; never reads the value out on macOS.
export const hasSecret = (service, name) => backend().has(service, name);

// ── CLI ────────────────────────────────────────────────────────
function loadEntity() {
  try { return JSON.parse(readFileSync(process.env.KUN_ENTITY || join(process.env.HOME || homedir(), ".claude/state/entity.json"), "utf8")); }
  catch { return {}; }
}

function readStdin() {
  const chunks = []; const buf = Buffer.alloc(65536);
  for (;;) {
    let n;
    try { n = readSync(0, buf, 0, buf.length, null); } catch (e) { if (e.code === "EAGAIN") continue; if (e.code === "EOF") break; throw e; }
    if (!n) break;
    chunks.push(Buffer.from(buf.subarray(0, n)));
  }
  return Buffer.concat(chunks).toString("utf8").replace(/\r?\n$/, "");
}

const die = (msg, code = 1) => { console.error(`keychain: ${msg}`); process.exit(code); };

function main(argv) {
  const a = parseArgs(argv);
  const svc = resolveService(a, loadEntity());
  const b = backend();
  const need = () => a.names[0] || die(`usage: keychain.mjs ${a.cmd} NAME`, 2);
  switch (a.cmd) {
    case "set": {
      const name = need();
      const v = readStdin();
      if (!v) die(`no value for ${name} on stdin`, 2);
      if (!b.set(svc, name, v)) die(`could not store ${name}`);
      console.error(`stored ${svc}/${name}`);
      return 0;
    }
    case "has": return b.has(svc, need()) ? 0 : 1;
    case "delete": return b.del(svc, need()) ? 0 : 1;
    case "list": for (const n of b.list(svc)) console.log(n); return 0;
    case "export": {
      const names = a.names.length ? a.names : b.list(svc);
      for (const n of names) { const v = b.get(svc, n); if (v != null) console.log(`export ${n}=${shellQuote(v)}`); }
      return 0;
    }
    case "env": {
      if (!a.rest.length) die("env needs a command after --", 2);
      const env = { ...process.env }; const missing = [];
      for (const n of a.names) { const v = b.get(svc, n); if (v == null) missing.push(n); else env[n] = v; }
      for (const r of a.refs) { const p = parseRef(r); const v = b.get(p.service, p.account); if (v == null) missing.push(`${p.service}/${p.account}`); else env[p.env] = v; }
      if (missing.length) console.error(`keychain: not found: ${missing.join(", ")}`);
      const r = spawnSync(a.rest[0], a.rest.slice(1), { env, stdio: "inherit" });
      return r.status ?? 1;
    }
    default:
      console.error("usage: keychain.mjs set|has|env|list|export|delete [--service X] [--ref svc/acct=ENV] NAME[,NAME] [-- cmd]");
      return a.cmd ? 2 : 0;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(main(process.argv.slice(2)));
