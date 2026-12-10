#!/usr/bin/env node
// Errand runner (engine Mac): does the onboarding requests a lead approved. See ../SKILL.md and bootstrap/CONTRACT.md section 7.
//
//   node .claude/skills/onboard-errand/scripts/run.mjs [--dry-run] [--login <login>] [--api <url>]
//
// Token: KUN_MACHINE_TOKEN, else the keychain (org.databayt.kun.machine, <login>/KUN_MACHINE_TOKEN). Needs engine rights.
import { execFileSync } from "node:child_process";

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(`--${n}`);
const opt = (n) => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const DRY = flag("dry-run");
const login = opt("login") || process.env.KUN_LOGIN || "abdout";
const api = (opt("api") || process.env.KUN_API || "https://kun.databayt.org").replace(/\/+$/, "");
const ORG = "databayt";
const validLogin = (s) => typeof s === "string" && /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(s);

function token() {
  const env = (process.env.KUN_MACHINE_TOKEN || "").trim();
  if (env) return env;
  try {
    return execFileSync("/usr/bin/security", ["find-generic-password", "-s", "org.databayt.kun.machine", "-a", `${login}/KUN_MACHINE_TOKEN`, "-w"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}

/** The shared secrets gist id, from the env or the engine Mac's Keychain (service databayt). Never printed. */
function secretsGist() {
  const env = (process.env.KUN_SECRETS_GIST || "").trim();
  if (env) return env;
  try {
    return execFileSync("/usr/bin/security", ["find-generic-password", "-s", "databayt", "-a", "KUN_SECRETS_GIST", "-w"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}

async function call(tok, method, path, body) {
  const res = await fetch(`${api}${path}`, {
    method,
    headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : {};
}

/** One request -> {action: "done"|"failed"|"leave", note}. Pure but for the gh call, which `run` injects. */
export function plan(req, gh, gistId = "") {
  const p = req.payload || {};
  switch (req.type) {
    case "github.invite": {
      const who = p.github || req.login;
      if (!validLogin(who)) return { action: "failed", note: `bad github login: ${String(who).slice(0, 40)}` };
      return { action: "gh", who };
    }
    case "crm.user":
      return { action: "failed", note: `needs the CRM admin UI (workspace ${req.workspace || "?"}): Twenty REST has no member-invite endpoint here` };
    case "neon.member":
      return { action: "failed", note: "needs the Neon console: no helper in the repo adds members" };
    case "alias":
    case "mailbox": // legacy synonym of "alias"
      return { action: "leave", note: `hand off to the org owner's Mac: node ~/kun/.claude/skills/account/scripts/account.mjs plan namecheap-alias --for person  (alias ${req.login}@<org domain>; then close request ${req.id})` };
    case "slack.invite":
      return { action: "leave", note: `run account: ${req.type} for ${req.login} (needs Abdout's signed-in browser), then close request ${req.id}` };
    case "gist.share": {
      // The teammate never has the id: it comes from Abdout's side — the note he typed when approving, else
      // the engine Mac's own store (KUN_SECRETS_GIST). It goes back only to the requesting login.
      const gist = (s) => (typeof s === "string" && /^[0-9a-f]{8,40}$/i.test(s.trim()) ? s.trim() : "");
      const id = gist(req.note) || gist(gistId);
      if (!id) return { action: "failed", note: "no gist id on the engine Mac: printf %s <id> | bash ~/kun/.claude/scripts/credentials.sh set KUN_SECRETS_GIST" };
      return { action: "done", note: `gist ${id}` };
    }
    default:
      return { action: "failed", note: `unknown type ${String(req.type).slice(0, 40)}` };
  }
}

async function main() {
  const tok = token();
  if (!tok) {
    console.error(`onboard-errand: no machine token (set KUN_MACHINE_TOKEN or the keychain: org.databayt.kun.machine / ${login}/KUN_MACHINE_TOKEN)`);
    process.exit(2);
  }
  const { requests = [] } = await call(tok, "GET", "/api/machine/requests?runnable=1");
  console.log(`onboard-errand: ${requests.length} approved request(s)${DRY ? " (dry run)" : ""}`);
  let failures = 0;
  for (const req of requests) {
    let r = plan(req, undefined, secretsGist());
    const tag = `${req.id} ${req.type} ${req.login}`;
    if (r.action === "gh") {
      if (DRY) {
        console.log(`  ${tag}: would PUT /orgs/${ORG}/memberships/${r.who} role=member`);
        continue;
      }
      try {
        const out = execFileSync("gh", ["api", "-X", "PUT", `/orgs/${ORG}/memberships/${r.who}`, "-f", "role=member", "--jq", ".state"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
        r = { action: "done", note: `invited ${r.who} to ${ORG} (${out || "ok"})` };
      } catch (e) {
        r = { action: "failed", note: `gh: ${String(e.stderr || e.message).trim().split("\n")[0].slice(0, 300)}` };
      }
    }
    if (r.action === "leave") {
      console.log(`  ${tag}: ${r.note}`);
      continue;
    }
    if (DRY) {
      console.log(`  ${tag}: would mark ${r.action} - ${r.note}`);
      continue;
    }
    try {
      await call(tok, "POST", `/api/machine/requests/${encodeURIComponent(req.id)}/${r.action}`, { note: r.note.slice(0, 500) });
      console.log(`  ${tag}: ${r.action} - ${r.note}`);
    } catch (e) {
      failures++;
      console.error(`  ${tag}: could not report ${r.action}: ${e.message}`);
    }
  }
  process.exit(failures ? 1 : 0);
}

import { fileURLToPath } from "node:url";
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().catch((e) => { console.error(`onboard-errand: ${e.message}`); process.exit(1); });
