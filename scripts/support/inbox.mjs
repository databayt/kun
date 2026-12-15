// inbox.mjs — pull the hogwarts support inbox (the report, chatbot and whatsapp doors) into cases.json.
//   loop.mjs inbox [--school <s>] [--dry-run]
// Contract (hogwarts): GET <base>/api/support/inbox?since=<ISO>&limit=100 -> { items, cursor };
//                      PATCH <base>/api/support/inbox { id, status?, caseId?, issueNumber? } -> { ok: true }.
// Base: SUPPORT_INBOX_URL (default https://balqalam.com). Token: SUPPORT_INBOX_TOKEN, else Keychain item
// "support-inbox-token". The token is never printed. The case row keeps only the scrubbed title snippet; the raw text goes to the
// private per-case file (~/.cache/support/<school>/cases/<id>.json, mode 0600, Mac-local) that every stage runner reads.
// A text the scrub gate blocks (or cannot check: it fails closed) becomes a case titled "[blocked by scrub]" and is still marked read.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { STATE_DIR, STAGES, SLA_MIN, readJson, writeJson, topicOf, scrubBatch, keychain, HERE, cacheRoot as defaultCacheRoot, rawFile, writePrivateJson } from "./lib.mjs";

export const DEFAULT_BASE = "https://balqalam.com";
const trim = (v) => (v || "").replace(/["\r\n]/g, "").trim();
export const inboxBase = () => trim(process.env.SUPPORT_INBOX_URL).replace(/\/+$/, "") || DEFAULT_BASE;
export const inboxToken = () => trim(process.env.SUPPORT_INBOX_TOKEN) || trim(keychain("support-inbox-token"));
const snippet = (t, n) => (t || "").replace(/\s+/g, " ").trim().slice(0, n);

/** "support" | "other" | "waiting": what Kun's judge made of a report (scripts/reports, the Reports screen). */
export function judged(issue) {
  if (!issue) return "waiting"; // GitHub did not answer: ask again next run
  const has = (l) => issue.labels.some((x) => x.name === l);
  return has("support") ? "support" : issue.state !== "OPEN" || has("accepted") || has("needs-human") ? "other" : "waiting";
}
function issueOf(n) {
  const r = spawnSync("gh", ["issue", "view", String(n), "--repo", "databayt/hogwarts", "--json", "state,labels"], { encoding: "utf8", timeout: 20_000 });
  try { return JSON.parse(r.stdout); } catch { return null; }
}
const WAIT_DAYS = 14;

function schools() {
  const dir = path.join(HERE, "schools");
  return fs.readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => ({ name: f.replace(/\.json$/, ""), ...JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) }));
}
// item.schoolDomain ("alabidae.balqalam.com" or "alabidae") / schoolId -> school config name; else the domain, else "unknown".
export function schoolOf(item, list = schools()) {
  const host = String(item.schoolDomain || "").toLowerCase().replace(/^https?:\/\//, "").split("/")[0];
  const hit = list.find((s) => (item.schoolId && s.schoolId === item.schoolId) || (host && host.split(".")[0] === s.subdomain));
  return hit ? hit.name : host || "unknown";
}

// scrubBatch takes one schoolId per call: group the new items by school id.
function scrubAll(fresh, scrub) {
  const results = new Array(fresh.length), by = new Map();
  fresh.forEach((i, k) => { const key = i.schoolId || ""; if (!by.has(key)) by.set(key, []); by.get(key).push(k); });
  for (const [sid, ks] of by) {
    const r = scrub(sid, ks.map((k) => snippet(fresh[k].text, 600) || "-"));
    ks.forEach((k, n) => { results[k] = r.results?.[n]; });
  }
  return results;
}

// Attachments (kind, key, mime, size; never the presigned url) go to a private per-case file; the case row keeps counts only.
const KINDS = ["image", "video", "audio", "file"];
export const mediaCounts = (atts) => {
  const m = { image: 0, video: 0, audio: 0, file: 0 };
  for (const a of atts || []) m[KINDS.includes(a.kind) ? a.kind : "file"]++;
  return Object.values(m).some((n) => n) ? m : null;
};

// Deliver an approved reply: PATCH { id, reply, status? } -> { ok, delivered: thread|notification|none|already|failed }. Never throws:
// a missing token, a network error or an HTTP error is { delivered: "failed", error } so the caller keeps the case at send.
// SUPPORT_INBOX_FIXTURE=<json file> ({ status, body }) replaces the network (PATCH bodies are appended to <file>.patches.jsonl) for tests.
export async function patchReply({ id, reply, status = "done" }, opts = {}) {
  const body = { id, reply, ...(status ? { status } : {}) };
  const fx = process.env.SUPPORT_INBOX_FIXTURE;
  if (fx && !opts.fetch) {
    fs.appendFileSync(fx + ".patches.jsonl", JSON.stringify(body) + "\n");
    const r = JSON.parse(fs.readFileSync(fx, "utf8"));
    if (r.status && r.status >= 400) return { delivered: "failed", error: "HTTP " + r.status };
    return { delivered: r.body?.ok === false ? "failed" : r.body?.delivered || "failed", item: r.body?.item, error: r.body?.ok === false ? "ok:false" : undefined };
  }
  const token = opts.token ?? inboxToken();
  if (!token) return { delivered: "failed", error: "no inbox token: set SUPPORT_INBOX_TOKEN or store Keychain item support-inbox-token" };
  try {
    const res = await (opts.fetch || globalThis.fetch)((opts.base || inboxBase()) + "/api/support/inbox", { method: "PATCH", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!res.ok) return { delivered: "failed", error: "HTTP " + res.status };
    const j = await res.json();
    return j.ok === false ? { delivered: "failed", error: "ok:false" } : { delivered: j.delivered || "failed", item: j.item };
  } catch (e) { return { delivered: "failed", error: String(e.message || e).split("\n")[0] }; }
}

// opts: { fetch, scrub, stateDir, now, dryRun, school, base, token, log }
export async function runInbox(opts = {}) {
  const f = opts.fetch || globalThis.fetch, scrub = opts.scrub || scrubBatch, log = opts.log || (() => {});
  const dir = opts.stateDir || STATE_DIR, CASES = path.join(dir, "cases.json"), META = path.join(dir, "cases-meta.json");
  const cacheRoot = opts.cacheRoot || defaultCacheRoot();
  const now = opts.now || (() => new Date()), dry = !!opts.dryRun, base = opts.base || inboxBase(), token = opts.token ?? inboxToken();
  if (!token) throw new Error("no inbox token: set SUPPORT_INBOX_TOKEN or store Keychain item support-inbox-token");
  const headers = { Authorization: "Bearer " + token, "Content-Type": "application/json" };
  const store = readJson(CASES, { updated: null, cases: [] }), meta = readJson(META, {});
  const cursor = typeof meta.inboxCursor === "string" ? meta.inboxCursor : "";
  // A report belongs to the desk only once the judge called it support. Until then its time is kept here (never its text),
  // and the read starts early enough to see it again.
  const waiting = Object.values(meta.inboxWaiting || {}).sort()[0];
  const since = waiting && cursor ? [cursor, new Date(new Date(waiting).getTime() - 1).toISOString()].sort()[0] : cursor;
  const res = await f(base + "/api/support/inbox?" + new URLSearchParams({ ...(since ? { since } : {}), limit: "100" }), { headers });
  if (!res.ok) throw new Error("inbox GET failed: HTTP " + res.status);
  const body = await res.json();
  const list = schools();
  const items = (body.items || []).filter((i) => !opts.school || schoolOf(i, list) === opts.school);
  const known = new Map(store.cases.filter((c) => c.inboxId).map((c) => [c.inboxId, c]));
  const still = {};
  const fresh = items.filter((i) => {
    if (known.has(i.id)) return false;
    if (i.door !== "report" || !i.issueNumber) return true;
    const v = judged((opts.issueOf || issueOf)(i.issueNumber));
    if (v === "waiting" && i.updatedAt && now() - new Date(i.createdAt || i.updatedAt) < WAIT_DAYS * 86_400_000) still[i.id] = i.updatedAt;
    return v === "support";
  });
  const out = { fetched: items.length, created: 0, updated: 0, blocked: 0, patched: 0, cases: [] };

  // existing: only a status change touches the row, and only its updatedAt (the remembered status lives in meta)
  for (const i of items) {
    const c = known.get(i.id); if (!c) continue;
    const m = (meta[c.id] ||= {});
    if (m.inboxStatus !== i.status) { m.inboxStatus = i.status; c.updatedAt = now().toISOString(); out.updated++; }
  }
  const scrubbed = scrubAll(fresh, scrub);
  fresh.forEach((i, k) => {
    const sname = schoolOf(i, list), ok = !!scrubbed[k]?.ok, text = ok ? snippet(i.text, 600) : "";
    const topic = ok ? topicOf(text, false) : "other";
    const opened = new Date(i.createdAt || now()), openedAt = opened.toISOString();
    const day = opened.toLocaleDateString("en-CA").replaceAll("-", "");
    const seq = store.cases.filter((x) => x.id.startsWith(sname + "-" + day + "-")).length + 1;
    const id = sname + "-" + day + "-" + String(seq).padStart(3, "0");
    const c = {
      id, school: sname, issue: i.issueNumber ?? null, url: i.issueNumber ? "https://github.com/databayt/hogwarts/issues/" + i.issueNumber : null,
      title: ok ? "[" + topic + "] " + (snippet(text, 60) || "(no text)") : "[blocked by scrub]",
      topic, stage: STAGES[0], lane: "human", tier: 1, openedAt, slaDueAt: new Date(opened.getTime() + SLA_MIN[1] * 60000).toISOString(),
      waitingOn: "human", draftPath: null, updatedAt: now().toISOString(),
      door: i.door || null, senderRole: i.senderRole ?? null, inboxId: i.id,
      media: mediaCounts(i.attachments), readAt: null,
    };
    store.cases.push(c);
    if (c.media && !dry) {
      fs.mkdirSync(path.join(cacheRoot, sname, "media", id), { recursive: true, mode: 0o700 });
      writeJson(path.join(cacheRoot, sname, "media", id, "attachments.json"), {
        inboxId: i.id, createdAt: i.createdAt || null, lang: i.lang || null,
        attachments: i.attachments.map((a) => ({ kind: a.kind, key: a.key, mime: a.mime, size: a.size })),
      });
    }
    if (!dry) {
      // The private raw case: what classify.mjs (and every stage runner) reads. Unscrubbed text stays on this Mac, mode 0600.
      writePrivateJson(rawFile(sname, id, cacheRoot), {
        id, school: sname, chat: "door:" + (i.door || "unknown"), door: i.door || null, senderRole: i.senderRole ?? null, lang: i.lang || null,
        inboxId: i.id, sourceRef: i.sourceRef ?? null, issueNumber: i.issueNumber ?? null, createdAt: i.createdAt || openedAt,
        text: i.text || "", scrubbedText: ok && i.text ? snippet(i.text, 600) : null,
      });
    }
    meta[id] = { source: "inbox-" + (i.door || "unknown"), inboxStatus: i.status, ...(ok ? {} : { blocked: "text blocked by scrub - not stored" }) };
    out.created++; if (!ok) out.blocked++;
    out.cases.push({ id, inboxId: i.id, door: c.door, title: c.title });
  });

  if (dry) { log("inbox (dry-run): would add " + JSON.stringify(out.cases) + " and PATCH each as read"); return { ...out, dryRun: true }; }
  for (const x of out.cases) {
    const p = await f(base + "/api/support/inbox", { method: "PATCH", headers, body: JSON.stringify({ id: x.inboxId, status: "read", caseId: x.id }) });
    if (p.ok) out.patched++; else log("inbox: PATCH " + x.inboxId + " failed HTTP " + p.status);
  }
  const next = body.cursor || items.map((i) => i.updatedAt).filter(Boolean).sort().pop();
  if (next) meta.inboxCursor = [next, cursor].sort().pop(); // an early read never moves it back
  meta.inboxWaiting = still;
  store.updated = now().toISOString();
  writeJson(CASES, store); writeJson(META, meta);
  log("inbox: " + out.created + " new (" + out.blocked + " blocked), " + out.updated + " status change(s), " + out.patched + " patched");
  return out;
}
