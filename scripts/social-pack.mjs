#!/usr/bin/env node
// A delivered content pack -> the CDN and the review queue.
//
// A teammate hands over a month of finished posts: one folder per post with
// النصوص.txt (header, optional ⚠️ conditions, then `===== <Platform> =====`
// sections), the media beside it, and a CSV schedule. This script moves that
// work as it is written. It never rewrites a word, never approves, never
// schedules, never publishes: the rows it files are `answered` asks, the same
// shape `social-drafts.mjs queue` loads, so a person approves each post in the
// Kun app or on /social.
//
//   node scripts/social-pack.mjs plan   <dir> [--json] [--wa <digits>] [--include-conditional]
//   node scripts/social-pack.mjs upload <dir> [--dry]
//   node scripts/social-pack.mjs import <dir> --wa <digits> [--dry] [--include-conditional]
//   node scripts/social-pack.mjs verify <dir>
//   node scripts/social-pack.mjs dates  <dir> [--dry]
//
// `dates` fills "plannedFor" on rows imported earlier (matched by the
// `[<code>-FB]` token in `brief`), only while the row is still `answered`.
// The column comes from migration 20261208120000_social_draft_planned_for,
// which must be applied first. import writes it too.
//
// <dir> is the extracted top folder. The pack's own decisions (moved dates,
// holds, conditions, requester, brand) live in an `overrides.json` kept in the
// PRIVATE pack folder, found in <dir>, its parent or its grandparent (or
// --overrides <file>). None of them is in this file. Shape:
//
//   { "pack": "...", "brand": "balqalam", "requestedBy": "<email>",
//     "month": "2026-12", "time": "20:30",
//     "posts": { "<header tracking code>": { "date": "YYYY-MM-DD",
//                                           "hold": "why", "conditional": "why" } } }
//
// Optional: "lang": "en" reads an English pack (Copy.txt, English headers) and
// files the text in `en` with `ar` empty; the default is "ar". "undated": true
// files every row without a planned day. "upload": true on a held post puts its
// files on the CDN while the post stays out of the queue.
//
// A post with a ⚠️ block that overrides do not classify is NOT imported
// (fail closed). A key in `posts` that matches no post is an error.
//
// Rows are imported as Facebook drafts; approving one for a date fans it out
// to the brand's default channels (lib/social-core.ts withDefaultChannels:
// balqalam → Facebook, Instagram, and TikTok for a reel). Every platform's
// text, the CDN urls and the tracking codes go to a private manifest.json
// beside overrides.json. Every PNG uploaded also gets a same-name .jpg
// sibling, because Instagram's Graph API takes JPEG only (lib/instagram.ts).

import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { checkCraft, formatCraft } from "./lib/craft.mjs";

export const BUCKET = "databayt-cdn";
export const CDN = "https://cdn.databayt.org";
export const WA_PLACEHOLDER = "{{رقم_واتساب}}";
export const WA_PLACEHOLDER_EN = "{{WHATSAPP_NUMBER}}";
export const MAX_TEXT = 4000; // publishSchema in src/lib/social-core.ts
export const MAX_MEDIA = 10; // publishSchema
const CACHE = "public, max-age=31536000, immutable";
const TYPES = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".mp4": "video/mp4",
  ".pdf": "application/pdf",
};

// ── Small parsers ─────────────────────────────────────────────────────

// Strip only the BOM and CR; everything else in the text is the writer's.
export function normalize(s) {
  return s.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
}

// Outer blank lines and trailing space only; the inside is untouched.
function trimOuter(s) {
  return s.replace(/^(?:[ \t]*\n)+/, "").replace(/\s+$/, "");
}

// RFC-4180-ish state machine: quoted fields may hold commas, quotes ("") and
// newlines. Returns objects keyed by the header row.
export function parseCsv(raw) {
  const text = normalize(raw);
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  const [head, ...body] = rows.filter((r) => r.some((x) => x !== ""));
  if (!head) return [];
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
}

const H = {
  date: "التاريخ",
  platform: "المنصة",
  title: "العنوان",
  text: "النص",
  media: "الوسائط",
  wa: "رابط واتساب",
  code: "رمز التتبع",
  time: "الوقت (السودان)",
  warn: "تنبيهات",
};

// What differs between an Arabic and an English pack. `csv` maps the English
// column names onto H, so everything after the read is language-blind.
const LANGS = {
  ar: { texts: "النصوص.txt", cover: "غلاف", wa: WA_PLACEHOLDER, csv: null },
  en: {
    texts: "Copy.txt",
    cover: "Video cover",
    wa: WA_PLACEHOLDER_EN,
    csv: {
      Date: H.date,
      Platform: H.platform,
      Title: H.title,
      Copy: H.text,
      Media: H.media,
      "WhatsApp link": H.wa,
      "Tracking code": H.code,
      "Time (Sudan)": H.time,
      Flags: H.warn,
    },
  },
};

function langOf(ov) {
  const lang = ov.lang ?? "ar";
  if (!Object.hasOwn(LANGS, lang)) throw new Error(`overrides.json: "lang" must be ar or en, got "${lang}"`);
  return lang;
}

// One post's النصوص.txt (Copy.txt in an English pack) -> header, conditions, per-platform sections.
export function parseTexts(raw) {
  const lines = normalize(raw).split("\n");
  const sectionAt = lines
    .map((l, i) => ({ m: /^===== (.+?) =====\s*$/.exec(l), i }))
    .filter((x) => x.m);
  const headEnd = sectionAt.length ? sectionAt[0].i : lines.length;
  const head = lines.slice(0, headEnd);
  const title = (head[0] ?? "").trim();
  const when = /(\d{4}-\d{2}-\d{2})\s*·\s*(\d{2}:\d{2})/.exec(head[1] ?? "");
  const meta = {};
  const conditions = [];
  let inWarn = false;
  for (const l of head.slice(2)) {
    if (l.startsWith("⚠️")) {
      inWarn = true;
      continue;
    }
    if (inWarn) {
      const b = /^\s*[-•]\s*(.+)$/.exec(l);
      if (b) {
        conditions.push(b[1].trim());
        continue;
      }
      if (l.trim() === "") continue;
      inWarn = false;
    }
    const kv = /^([^:]+):\s*(.*)$/.exec(l);
    if (kv) meta[kv[1].trim()] = kv[2].trim();
  }
  const sections = {};
  sectionAt.forEach((s, k) => {
    const end = sectionAt[k + 1]?.i ?? lines.length;
    sections[s.m[1].trim()] = trimOuter(lines.slice(s.i + 1, end).join("\n"));
  });
  return {
    title,
    date: when?.[1] ?? null,
    time: when?.[2] ?? null,
    format: meta["الصيغة"] ?? meta.Format ?? null,
    platforms: (meta["المنصات"] ?? meta.Platforms ?? "").split(/[،,]/).map((x) => x.trim()).filter(Boolean),
    code: meta["رمز التتبع"] ?? meta["Tracking code"] ?? null,
    audience: meta["الجمهور"] ?? meta.Audience ?? null,
    conditions,
    sections,
  };
}

const num = (name) => {
  const m = /(\d+)\D*$/.exec(basename(name, extname(name)));
  return m ? Number(m[1]) : 0;
};

export function weekdayAr(date) {
  return new Intl.DateTimeFormat("ar", { weekday: "long", timeZone: "UTC" }).format(
    new Date(`${date}T12:00:00Z`),
  );
}

// ── The pack ──────────────────────────────────────────────────────────

export function findOverrides(dir, explicit) {
  if (explicit) return resolve(explicit);
  for (const d of [dir, dirname(dir), dirname(dirname(dir))]) {
    const p = join(resolve(d), "overrides.json");
    if (existsSync(p)) return p;
  }
  throw new Error(`no overrides.json in ${dir}, its parent or grandparent (or pass --overrides)`);
}

export function readPack(dirArg, { overridesPath } = {}) {
  const dir = resolve(dirArg);
  const ovPath = findOverrides(dir, overridesPath);
  const ov = JSON.parse(readFileSync(ovPath, "utf8"));
  const lang = langOf(ov);
  const L = LANGS[lang];
  const entries = readdirSync(dir, { withFileTypes: true });
  const postsDir = entries.find((e) => e.isDirectory() && /^1-/.test(e.name));
  if (!postsDir) throw new Error(`no "1-…" posts folder in ${dir}`);
  const csvFile = entries.find((e) => e.isFile() && /^2-.*\.csv$/i.test(e.name));
  const rawCsv = csvFile ? parseCsv(readFileSync(join(dir, csvFile.name), "utf8")) : [];
  const csv = L.csv
    ? rawCsv.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [L.csv[k] ?? k, v])))
    : rawCsv;

  const month = ov.month ?? null;
  const posts = [];
  for (const e of readdirSync(join(dir, postsDir.name), { withFileTypes: true })) {
    if (!e.isDirectory() || !/^\d+\s*-/.test(e.name)) continue;
    const folder = join(dir, postsDir.name, e.name);
    const tf = join(folder, L.texts);
    if (!existsSync(tf)) throw new Error(`${e.name}: no ${L.texts}`);
    const t = parseTexts(readFileSync(tf, "utf8"));
    if (!t.code || !t.date) throw new Error(`${e.name}: header lacks a tracking code or a date`);
    const files = readdirSync(folder).filter((f) => f !== L.texts && !f.startsWith("."));
    const isImg = (f) => /\.(png|jpe?g)$/i.test(f);
    const cover = files.find((f) => isImg(f) && f.startsWith(L.cover));
    const images = files
      .filter((f) => isImg(f) && f !== cover)
      .sort((a, b) => num(a) - num(b) || a.localeCompare(b));
    const videos = files.filter((f) => /\.mp4$/i.test(f));
    const pdfs = files.filter((f) => /\.pdf$/i.test(f));
    const rows = csv.filter((r) => (r[H.code] ?? "").startsWith(`${t.code}-`));
    const fbRow = rows.find((r) => r[H.platform] === "Facebook") ?? null;
    posts.push({
      order: Number(/^\d+/.exec(e.name)[0]),
      folderName: e.name,
      folder,
      lang,
      ...t,
      files: { cover, images, videos, pdfs },
      csvRows: rows,
      fbRow,
    });
  }
  posts.sort((a, b) => a.order - b.order);

  const overrides = ov.posts ?? {};
  const known = new Set(posts.map((p) => p.code));
  for (const k of Object.keys(overrides)) {
    if (!known.has(k)) throw new Error(`overrides.json names ${k}, which matches no post`);
  }
  return { dir, ovPath, ov, month: month ?? posts[0]?.date?.slice(0, 7), posts, overrides };
}

// Deterministic, ASCII keys. Videos: balqalam/video/reel/<subject>/sd-<lang>/fb-9x16.mp4;
// stills: balqalam/social/<month>/<slug>/NN.<ext>.
export function allowedKey(key) {
  if (key.startsWith("balqalam/promo/")) return false;
  return /^balqalam\/(video\/reel\/[a-z0-9-]+\/sd-(?:ar|en)|social\/\d{4}-\d{2}\/[a-z0-9-]+)\/[a-z0-9._-]+$/.test(key);
}

function mustKey(key) {
  if (!allowedKey(key)) throw new Error(`refusing key outside the allowlist (or under balqalam/promo/): ${key}`);
  return key;
}

export function subjectOf(post) {
  const m = (post.fbRow?.[H.media] ?? "").split("|").map((s) => s.trim()).find((s) => /\.mp4$/i.test(s));
  let base = m ? basename(m, ".mp4").replace(/^v\d+-/, "") : "";
  // The language is already in the folder: natija-en -> natija/sd-en.
  if (post.lang === "en") base = base.replace(/-en$/, "");
  return /^[a-z0-9-]+$/.test(base) ? base : post.code.toLowerCase();
}

export function mediaKeys(post, month) {
  const f = post.files;
  const slug = post.code.toLowerCase();
  const out = [];
  const add = (name, key, role) => {
    const ext = extname(name).toLowerCase();
    out.push({ src: join(post.folder, name), name, key: mustKey(key), type: TYPES[ext], role });
  };
  if (f.videos.length) {
    if (f.videos.length > 1) throw new Error(`${post.folderName}: more than one video`);
    const base = `balqalam/video/reel/${subjectOf(post)}/sd-${post.lang ?? "ar"}`;
    add(f.videos[0], `${base}/fb-9x16.mp4`, "video");
    if (f.cover) add(f.cover, `${base}/fb-9x16-cover${extname(f.cover).toLowerCase()}`, "cover");
  }
  f.images.forEach((n, i) =>
    add(n, `balqalam/social/${month}/${slug}/${String(i + 1).padStart(2, "0")}${extname(n).toLowerCase()}`, "image"),
  );
  f.pdfs.forEach((n, i) =>
    add(n, `balqalam/social/${month}/${slug}/linkedin${i ? `-${i + 1}` : ""}.pdf`, "pdf"),
  );
  return out;
}

const tooLong = (s) => s.length > MAX_TEXT;

// Everything `plan`, `upload` and `import` agree on.
export function buildPlan(pack, { wa, includeConditional = false } = {}) {
  const lang = langOf(pack.ov);
  const token = LANGS[lang].wa;
  const undated = pack.ov.undated === true;
  const items = pack.posts.map((p) => {
    const o = pack.overrides[p.code] ?? {};
    const date = o.date ?? p.date;
    const time = pack.ov.time ?? p.time ?? "20:30";
    let status = "ready";
    let reason = null;
    if (o.hold) {
      status = "held";
      reason = o.hold;
    } else if (o.conditional) {
      status = "conditional";
      reason = o.conditional;
    } else if (p.conditions.length) {
      status = "unclassified";
      reason = p.conditions.join(" · ");
    }
    const fbText = p.sections.Facebook ?? null;
    const fbCode = p.fbRow?.[H.code] ?? `${p.code}-FB`;
    const media = mediaKeys(p, pack.month);
    const attach = p.files.videos.length
      ? media.filter((m) => m.role === "video")
      : media.filter((m) => m.role === "image");
    const notes = [];
    if (fbText != null) {
      const csvText = p.fbRow ? trimOuter(normalize(p.fbRow[H.text] ?? "")) : null;
      if (csvText != null && csvText !== fbText) notes.push("Facebook text differs between " + LANGS[lang].texts + " and the CSV");
      if (!p.fbRow) notes.push("no Facebook row in the CSV");
      const probe = fbText.replaceAll(token, wa ?? "000000000000");
      if (tooLong(probe)) notes.push(`text is ${probe.length} chars, over ${MAX_TEXT}`);
      if (/\{\{/.test(probe)) notes.push("an unreplaced {{…}} placeholder");
      if (attach.length > MAX_MEDIA) notes.push(`${attach.length} media, over ${MAX_MEDIA}`);
      if (!attach.length) notes.push("no media");
    }
    const brief = buildBrief({ date, time, title: p.title, fbCode, reason, status, undated });
    const craft = fbText == null
      ? []
      : checkCraft({
          ar: "",
          en: "",
          [lang]: fbText.replaceAll(token, wa ?? "000000000000"),
          brand: pack.ov.brand,
          channel: "facebook",
          allowedFrom: brief,
        });
    return {
      order: p.order,
      folderName: p.folderName,
      title: p.title,
      code: p.code,
      fbCode,
      originalDate: p.date,
      date,
      time,
      ...(undated ? { undated } : {}),
      ...(o.upload === true ? { uploadHeld: true } : {}),
      status,
      reason,
      conditions: p.conditions,
      hasFacebook: fbText != null,
      shape: p.files.videos.length ? "reel" : attach.length > 1 ? "carousel" : "photo",
      media,
      attach,
      notes,
      craft,
      brief,
      _post: p,
    };
  });
  const importable = items
    .filter((i) => i.hasFacebook && (i.status === "ready" || (i.status === "conditional" && includeConditional)))
    .sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order);
  return { items, importable };
}

/** "2026-12-08" + "20:30" in Africa/Khartoum (UTC+2, no DST) -> a Date; null when either part is not valid. */
export function khartoumInstant(date, time) {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date ?? "");
  const t = /^(\d{1,2}):(\d{2})$/.exec(time ?? "");
  if (!d || !t) return null;
  const [y, mo, da, h, mi] = [d[1], d[2], d[3], t[1], t[2]].map(Number);
  if (h > 23 || mi > 59) return null;
  const wall = new Date(Date.UTC(y, mo - 1, da, h, mi));
  if (wall.getUTCMonth() !== mo - 1 || wall.getUTCDate() !== da) return null;
  return new Date(wall.getTime() - 2 * 3600_000);
}

/**
 * A Date as the UTC text a `timestamp without time zone` column must get. The
 * driver writes a raw Date in this computer's local time, the column drops the
 * offset, and Prisma then reads it as UTC: two hours late from Khartoum.
 */
export const utcText = (d) => d.toISOString().replace("Z", "");

export function buildBrief({ date, time, title, fbCode, reason, status, undated = false }) {
  const head = undated
    ? `${title} · [${fbCode}]`
    : `${date} (${weekdayAr(date)}) · ${title} · [${fbCode}]`;
  const tail = [undated
    ? "بلا موعد: يختار المراجع اليوم والساعة عند الاعتماد. المنشور جاهز للمراجعة، لا جدولة ولا نشر قبل اعتماد شخص."
    : `الموعد المخطّط: ${time} بتوقيت السودان (Africa/Khartoum). المنشور جاهز للمراجعة، لا جدولة ولا نشر قبل اعتماد شخص.`];
  if (status === "conditional" && reason) tail.push(`⚠️ شرط قبل النشر: ${reason}`);
  return `${head}\n${tail.join("\n")}`;
}

// ── Upload ────────────────────────────────────────────────────────────

const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
const md5 = (file) => createHash("md5").update(readFileSync(file)).digest("hex");

export function awsS3() {
  const run = (args) =>
    execFileSync("aws", ["s3api", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  return {
    head(key) {
      try {
        const o = JSON.parse(run(["head-object", "--bucket", BUCKET, "--key", mustKey(key)]));
        return { size: o.ContentLength, etag: String(o.ETag ?? "").replaceAll('"', ""), sha256: o.Metadata?.sha256 };
      } catch (e) {
        const msg = `${e.stderr ?? ""}${e.message ?? ""}`;
        if (/\b404\b|Not Found/.test(msg)) return null;
        throw new Error(`head-object ${key} failed: ${msg.trim().split("\n")[0]}`);
      }
    },
    put(key, file, type, sha) {
      // --if-none-match '*': S3 itself refuses to overwrite, whatever the race.
      run([
        "put-object", "--bucket", BUCKET, "--key", mustKey(key), "--body", file,
        "--content-type", type, "--cache-control", CACHE,
        "--metadata", `sha256=${sha}`, "--if-none-match", "*",
      ]);
    },
  };
}

// Instagram takes JPEG only, so each uploaded PNG gets a same-name .jpg next to
// it (lib/instagram.ts asks for the sibling). macOS `sips` converts; an
// existing sibling is left alone.
export function ensureJpegSiblings(rows, { dry = false, s3, log = console.log, convert } = {}) {
  const out = [];
  for (const r of rows) {
    if (!/\.png$/i.test(r.key) || !r.src) continue;
    const key = r.key.replace(/\.png$/i, ".jpg");
    if (s3.head(key)) {
      log(`skip (exists)    ${key}`);
      continue;
    }
    if (!dry) {
      const jpg = (convert ?? sipsJpeg)(r.src);
      s3.put(key, jpg, "image/jpeg", sha256(jpg));
    }
    out.push({ key, url: `${CDN}/${key}`, type: "image/jpeg" });
    log(`${dry ? "would " : ""}jpeg sibling     ${key}`);
  }
  return out;
}

function sipsJpeg(src) {
  const dir = join(tmpdir(), "social-pack-jpeg");
  mkdirSync(dir, { recursive: true });
  const out = join(dir, `${sha256(src).slice(0, 16)}.jpg`);
  execFileSync("sips", ["-s", "format", "jpeg", "-s", "formatOptions", "92", src, "--out", out], { stdio: "ignore" });
  return out;
}

// A held post's files stay off the (public) CDN unless overrides say otherwise.
const uploads = (i) => i.status !== "held" || i.uploadHeld === true;

// Plan the upload of every post's media that may go up: skip identical, stop on different.
export function uploadAll(plan, { dry = false, s3, log = console.log } = {}) {
  const files = [];
  const seen = new Set();
  for (const i of plan.items) {
    if (!uploads(i)) continue;
    for (const m of i.media) if (!seen.has(m.key)) (seen.add(m.key), files.push(m));
  }
  const rows = [];
  for (const m of files) {
    const size = statSync(m.src).size;
    const sha = sha256(m.src);
    const have = s3.head(m.key);
    let action = "upload";
    if (have) {
      const same = have.size === size && (have.sha256 === sha || have.etag === md5(m.src));
      if (!same) {
        throw new Error(
          `STOP: ${m.key} already exists and differs (remote ${have.size} bytes, local ${size}). Nothing was overwritten.`,
        );
      }
      action = "skip (identical)";
    }
    rows.push({ key: m.key, url: `${CDN}/${m.key}`, type: m.type, size, sha256: sha, action, src: m.src });
    if (action === "upload" && !dry) s3.put(m.key, m.src, m.type, sha);
    log(`${dry ? "would " : ""}${action.padEnd(16)} ${String(size).padStart(9)}  ${m.key}`);
  }
  return rows;
}

export async function verifyUrls(rows, { fetchImpl = fetch } = {}) {
  const out = [];
  for (const r of rows) {
    const res = await fetchImpl(r.url, { method: "HEAD" });
    const type = res.headers.get("content-type");
    const len = Number(res.headers.get("content-length"));
    const ok = res.status === 200 && type === r.type && len === r.size;
    out.push({ url: r.url, status: res.status, type, bytes: len, ok });
  }
  return out;
}

// ── Import ────────────────────────────────────────────────────────────

const newId = () => `c${randomUUID().replace(/-/g, "").slice(0, 24)}`;
const likeEscape = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

// Craft findings are advice here, never a gate: the text is the writer's.
export const asWarnings = (findings) =>
  formatCraft(findings.map((f) => ({ ...f, severity: "warn", rule: f.severity === "fail" ? `${f.rule} (rule says fail)` : f.rule })));

export function checkWa(wa) {
  if (!wa) throw new Error("import needs --wa <digits> (international format, no +): the WhatsApp placeholder is never filled by guess");
  if (!/^\d{8,15}$/.test(wa)) throw new Error(`--wa must be 8-15 digits, got "${wa}"`);
  return wa;
}

export function renderRows(plan, { wa, brand, requestedBy, month }) {
  checkWa(wa);
  return plan.importable.map((i) => {
    const lang = i._post.lang ?? "ar";
    const text = i._post.sections.Facebook.replaceAll(LANGS[lang].wa, wa);
    if (/\{\{/.test(text)) throw new Error(`${i.fbCode}: an unreplaced {{…}} placeholder remains`);
    if (tooLong(text)) throw new Error(`${i.fbCode}: ${text.length} chars after substitution, over ${MAX_TEXT}`);
    const plannedFor = i.undated ? null : khartoumInstant(i.date, i.time);
    if (!plannedFor && !i.undated) throw new Error(`${i.fbCode}: cannot read the planned date "${i.date}" "${i.time}"`);
    if (!i.attach.length) throw new Error(`${i.fbCode}: no media`);
    if (i.attach.length > MAX_MEDIA) throw new Error(`${i.fbCode}: ${i.attach.length} media, over ${MAX_MEDIA}`);
    return {
      i,
      brand,
      requestedBy,
      ar: lang === "ar" ? text : null,
      en: lang === "en" ? text : null,
      brief: i.brief,
      mediaUrls: i.attach.map((m) => `${CDN}/${m.key}`),
      shape: i.shape,
      plannedFor,
      note: `import ${month} pack · ${i.fbCode}`,
      craft: checkCraft({ ar: "", en: "", [lang]: text, brand, channel: "facebook", allowedFrom: i.brief }),
    };
  });
}

export async function importRows(rows, { sql, dry = false, log = console.log, now = Date.now() } = {}) {
  let queued = 0;
  let skipped = 0;
  const base = now - rows.length * 1000;
  for (const [k, r] of rows.entries()) {
    const token = `%[${likeEscape(r.i.fbCode)}]%`;
    const have = await sql`
      SELECT "id" FROM "SocialDraftRequest"
       WHERE "brand" = ${r.brand} AND "brief" LIKE ${token}`;
    const tag = `${r.i.undated ? "(no date) " : r.i.date}  ${r.i.fbCode.padEnd(14)} ${r.i.title}  media=${r.mediaUrls.length}`;
    if (have.length) {
      skipped++;
      log(`skip (already queued)  ${tag}`);
      continue;
    }
    if (dry) {
      queued++;
      log(`would queue  ${tag}  ${r.en == null ? "ar" : "en"}=${(r.en ?? r.ar).length} chars`);
      continue;
    }
    // createdAt carries the order: /social lists answered drafts oldest first,
    // so the earliest planned date is the oldest row.
    const createdAt = new Date(base + k * 1000);
    await sql`
      INSERT INTO "SocialDraftRequest"
        ("id", "brand", "brief", "requestedBy", "status", "ar", "en", "note",
         "mediaUrls", "channel", "shape", "createdAt", "answeredAt", "plannedFor")
      VALUES (${newId()}, ${r.brand}, ${r.brief}, ${r.requestedBy}, 'answered', ${r.ar}, ${r.en},
              ${r.note}, ${r.mediaUrls}, 'facebook', ${r.shape}, ${utcText(createdAt)}, now(), ${r.plannedFor ? utcText(r.plannedFor) : null})`;
    queued++;
    log(`queued  ${tag}`);
  }
  return { queued, skipped };
}

// ── Dates ─────────────────────────────────────────────────────────────

// Fill "plannedFor" on rows imported before the column existed. Matched on the
// brand and the `[<code>-FB]` token; only a row still `answered` is touched,
// and the UPDATE repeats that condition so an approval racing this cannot be
// disturbed. Never creates, approves, schedules or publishes.
export async function fillDates(plan, { brand, sql, dry = false, log = console.log } = {}) {
  const counts = { filled: 0, unchanged: 0, skipped: 0, missing: 0 };
  for (const i of plan.importable) {
    if (i.undated) continue;
    const when = khartoumInstant(i.date, i.time);
    const tag = `${i.date} ${i.time}  ${i.fbCode.padEnd(14)} ${i.title}`;
    if (!when) throw new Error(`${i.fbCode}: cannot read the planned date "${i.date}" "${i.time}"`);
    const token = `%[${likeEscape(i.fbCode)}]%`;
    const rows = await sql`
      SELECT "id", "status", to_char("plannedFor", 'YYYY-MM-DD"T"HH24:MI:SS.MS') AS "plannedFor" FROM "SocialDraftRequest"
       WHERE "brand" = ${brand} AND "brief" LIKE ${token}`;
    if (!rows.length) {
      counts.missing++;
      log(`not imported  ${tag}`);
      continue;
    }
    for (const row of rows) {
      if (row.status !== "answered") {
        counts.skipped++;
        log(`skip (${row.status})  ${tag}`);
      } else if (row.plannedFor === utcText(when)) {
        counts.unchanged++;
        log(`unchanged  ${tag}`);
      } else if (dry) {
        counts.filled++;
        log(`would set ${when.toISOString()}  ${tag}`);
      } else {
        await sql`
          UPDATE "SocialDraftRequest" SET "plannedFor" = ${utcText(when)}
           WHERE "id" = ${row.id} AND "status" = 'answered'`;
        counts.filled++;
        log(`set ${when.toISOString()}  ${tag}`);
      }
    }
  }
  return counts;
}

// ── Manifest (private, every platform) ────────────────────────────────

export function buildManifest(plan, pack, uploaded = []) {
  const urlOf = new Map(uploaded.map((u) => [u.key, u]));
  return {
    pack: pack.ov.pack ?? null,
    generatedAt: new Date().toISOString(),
    posts: plan.items.map((i) => ({
      folder: i.folderName,
      title: i.title,
      code: i.code,
      originalDate: i.originalDate,
      date: i.date,
      time: i.time,
      status: i.status,
      reason: i.reason,
      conditions: i.conditions,
      media: i.media.map((m) => ({
        file: m.name,
        role: m.role,
        key: m.key,
        url: `${CDN}/${m.key}`,
        uploaded: uploads(i) && urlOf.has(m.key),
      })),
      platforms: Object.fromEntries(
        Object.entries(i._post.sections).map(([name, text]) => {
          const row = i._post.csvRows.find((r) => r[H.platform] === name);
          return [name, {
            text,
            trackingCode: row?.[H.code] ?? null,
            csvDate: row?.[H.date] ?? null,
            csvTime: row?.[H.time] ?? null,
            waLink: row?.[H.wa] ?? null,
          }];
        }),
      ),
    })),
  };
}

// ── CLI ───────────────────────────────────────────────────────────────

function flagOf(argv, name) {
  const i = argv.indexOf(`--${name}`);
  return i > -1 ? argv[i + 1] : undefined;
}

function printPlan(plan, json) {
  if (json) {
    console.log(JSON.stringify(plan.items.map(({ _post, ...rest }) => ({ ...rest, craft: rest.craft.map((f) => f.rule) })), null, 2));
    return;
  }
  for (const i of plan.items.filter((x) => x.hasFacebook)) {
    const imp = plan.importable.includes(i) ? "IMPORT" : i.status === "held" ? "HELD" : i.status.toUpperCase();
    const move = i.undated ? `no date (pack says ${i.originalDate})` : i.date === i.originalDate ? i.date : `${i.date} (was ${i.originalDate})`;
    const cond = i.reason ? `  ⚠️ ${i.reason}` : "";
    const warn = i.craft.length ? `  craft: ${[...new Set(i.craft.map((f) => f.rule))].join(",")}` : "";
    const notes = i.notes.length ? `  !! ${i.notes.join("; ")}` : "";
    console.log(`${imp.padEnd(11)} ${move} ${i.time}  ${i.fbCode}  ${i.title}  media=${i.attach.length}${i.shape === "reel" ? " (video only)" : ""}${cond}${warn}${notes}`);
  }
}

async function main(argv) {
  const [command, dirArg] = argv;
  if (!["plan", "upload", "import", "verify", "dates"].includes(command) || !dirArg) {
    console.error("Usage: social-pack.mjs plan|upload|import|verify|dates <dir> [--json] [--dry] [--wa <digits>] [--include-conditional] [--overrides f] [--manifest f]");
    process.exit(1);
  }
  const here = dirname(fileURLToPath(import.meta.url));
  const { default: dotenv } = await import("dotenv");
  dotenv.config({ path: join(here, "..", ".env"), quiet: true });

  const dry = argv.includes("--dry");
  const wa = flagOf(argv, "wa");
  const pack = readPack(dirArg, { overridesPath: flagOf(argv, "overrides") });
  const plan = buildPlan(pack, { wa, includeConditional: argv.includes("--include-conditional") });
  const manifestPath = flagOf(argv, "manifest") ?? join(dirname(pack.ovPath), "manifest.json");
  const writeManifest = (uploaded) => {
    mkdirSync(dirname(manifestPath), { recursive: true });
    writeFileSync(manifestPath, JSON.stringify(buildManifest(plan, pack, uploaded), null, 2));
    console.log(`manifest -> ${manifestPath}`);
  };

  if (command === "plan") {
    printPlan(plan, argv.includes("--json"));
    for (const i of plan.importable) {
      if (i.craft.length) console.error(`\n${i.fbCode} (${i.title})\n${asWarnings(i.craft)}`);
    }
    if (argv.includes("--write-manifest")) writeManifest([]);
    return;
  }

  if (command === "upload") {
    if (!process.env.AWS_ACCESS_KEY_ID) throw new Error("AWS_ACCESS_KEY_ID is not set — check the central .env");
    const s3 = awsS3();
    const rows = uploadAll(plan, { dry, s3 });
    const jpegs = ensureJpegSiblings(rows, { dry, s3 });
    if (!dry && jpegs.length) {
      const bad = (await verifyUrls(jpegs)).filter((r) => !r.ok);
      for (const r of bad) console.log(`BAD  ${r.status} ${r.url}`);
      if (bad.length) process.exit(1);
    }
    if (!dry) {
      const res = await verifyUrls(rows);
      for (const r of res) console.log(`${r.ok ? "ok  " : "BAD "} ${r.status} ${r.type} ${r.bytes}  ${r.url}`);
      if (res.some((r) => !r.ok)) process.exit(1);
      writeManifest(rows);
    }
    return;
  }

  if (command === "verify") {
    const rows = uploadAll(plan, { dry: true, s3: awsS3(), log: () => {} });
    const res = await verifyUrls(rows);
    for (const r of res) console.log(`${r.ok ? "ok  " : "BAD "} ${r.status} ${r.type} ${r.bytes}  ${r.url}`);
    if (res.some((r) => !r.ok)) process.exit(1);
    return;
  }

  if (command === "dates") {
    const { neon } = await import("@neondatabase/serverless");
    const url = (process.env.DATABASE_URL ?? "").trim();
    if (!url) throw new Error("DATABASE_URL is not set — check the central .env");
    const c = await fillDates(plan, { brand: pack.ov.brand, sql: neon(url), dry });
    console.log(`${dry ? "checked" : "done"}: ${c.filled} to set, ${c.unchanged} unchanged, ${c.skipped} not answered, ${c.missing} not imported`);
    return;
  }

  // import
  const rows = renderRows(plan, {
    wa,
    brand: pack.ov.brand,
    requestedBy: pack.ov.requestedBy,
    month: pack.ov.pack ?? pack.month,
  });
  const { neon } = await import("@neondatabase/serverless");
  const url = (process.env.DATABASE_URL ?? "").trim();
  if (!url) throw new Error("DATABASE_URL is not set — check the central .env");
  const res = [];
  for (const u of new Set(rows.flatMap((r) => r.mediaUrls))) {
    res.push({ url: u, status: (await fetch(u, { method: "HEAD" })).status });
  }
  const missing = res.filter((r) => r.status !== 200);
  if (missing.length) {
    console.error(`media not on the CDN yet (run upload first):\n${missing.map((m) => `  ${m.status} ${m.url}`).join("\n")}`);
    if (!dry) process.exit(1);
  }
  for (const r of rows) {
    if (r.craft.length) console.error(`warn ${r.i.fbCode}\n${asWarnings(r.craft)}`);
  }
  const { queued, skipped } = await importRows(rows, { sql: neon(url), dry });
  console.log(`${dry ? "checked" : "queued"} ${queued}, already queued ${skipped}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
