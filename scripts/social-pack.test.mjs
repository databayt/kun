// node --test scripts/social-pack.test.mjs
// Invented fixtures only: no real pack content lives in this repo.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  allowedKey,
  buildBrief,
  buildManifest,
  buildPlan,
  checkWa,
  fillDates,
  importRows,
  khartoumInstant,
  mediaKeys,
  normalize,
  parseCsv,
  parseTexts,
  readPack,
  renderRows,
  uploadAll,
  WA_PLACEHOLDER,
} from "./social-pack.mjs";

const CSV_HEAD = ["التاريخ", "اليوم", "الوقت (السودان)", "المنصة", "الصيغة", "العنوان", "النص", "الوسائط", "رابط واتساب", "رابط الموقع UTM", "رمز التتبع", "تنبيهات", "الحالة"];
const q = (s) => `"${s.replaceAll('"', '""')}"`;
const csvRow = (o) => CSV_HEAD.map((h) => q(o[h] ?? "")).join(",");

const FB_TEXT = `سطر أول قصير\n\nفقرة ثانية فيها رابط ${WA_PLACEHOLDER}`;
function texts({ code, title, date, conds = [], fb = FB_TEXT, extra = "" }) {
  const warn = conds.length ? `\n⚠️ لا تنشر قبل:\n${conds.map((c) => `- ${c}`).join("\n")}\n` : "";
  return `﻿${title}\nالثلاثاء ${date} · 20:30 بتوقيت السودان\nالصيغة: x\nالمنصات: Facebook، LinkedIn\nرمز التتبع: ${code}\nالجمهور: y\n${warn}\n${
    fb == null ? "" : `===== Facebook =====\n${fb}\n\n`
  }===== LinkedIn =====\nنص لينكدإن${extra}\n`.replace(/\n/g, "\r\n");
}

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "pack-"));
  const dir = join(root, "x", "top");
  const posts = join(dir, "1- posts");
  const mk = (name, files, body) => {
    const f = join(posts, name);
    mkdirSync(f, { recursive: true });
    writeFileSync(join(f, "النصوص.txt"), body);
    for (const n of files) writeFileSync(join(f, n), n);
  };
  mk("01 - 01 ديسمبر - فيديو", ["a.mp4", "غلاف الفيديو.jpg"], texts({ code: "T-V1", title: "فيديو", date: "2030-01-01" }));
  mk("02 - 03 ديسمبر - شرائح", ["شريحة 02.png", "شريحة 10.png", "شريحة 01.png", "نسخة LinkedIn.pdf"], texts({ code: "T-C1", title: "شرائح", date: "2030-01-03" }));
  mk("03 - 04 ديسمبر - مشروط", ["صورة.png"], texts({ code: "T-C2", title: "مشروط", date: "2030-01-04", conds: ["تأكيد"] }));
  mk("04 - 05 ديسمبر - محجوز", ["صورة.png"], texts({ code: "T-H1", title: "محجوز", date: "2030-01-05", conds: ["موافقة"] }));
  mk("05 - 06 ديسمبر - ستوري", ["الستوري.png"], texts({ code: "T-S1", title: "ستوري", date: "2030-01-06", fb: null }));
  mk("06 - 07 ديسمبر - مجهول", ["صورة.png"], texts({ code: "T-U1", title: "مجهول", date: "2030-01-07", conds: ["شرط لا أحد صنّفه"] }));
  const rows = [
    ["T-V1", "T-V1-FB", "media/videos/v1-sample.mp4 | media/videos/v1-sample-cover.jpg"],
    ["T-C1", "T-C1-FB", "media/c1/c1-01.png"],
    ["T-C2", "T-C2-FB", "media/c2/c2.png"],
    ["T-H1", "T-H1-FB", "media/h1/h1.png"],
    ["T-U1", "T-U1-FB", "media/u1/u1.png"],
  ];
  writeFileSync(
    join(dir, "2- sched.csv"),
    `﻿${CSV_HEAD.map(q).join(",")}\r\n${rows
      .map(([, c, m]) => csvRow({ "المنصة": "Facebook", "رمز التتبع": c, "الوسائط": m, "النص": FB_TEXT }))
      .join("\r\n")}\r\n`,
  );
  const ov = {
    pack: "pack-t",
    brand: "balqalam",
    requestedBy: "who@example.org",
    month: "2030-01",
    time: "20:30",
    posts: {
      "T-V1": { date: "2030-01-09" },
      "T-C1": { date: "2030-01-08" },
      "T-C2": { conditional: "needs a check" },
      "T-H1": { hold: "consent" },
    },
  };
  const ovPath = join(root, "overrides.json");
  writeFileSync(ovPath, JSON.stringify(ov));
  return { root, dir, ovPath, ov };
}

test("parseCsv handles quoted commas, quotes and newlines", () => {
  const rows = parseCsv('﻿"a","b"\r\n"x, y","l1\nl2 ""q"""\r\n');
  assert.deepEqual(rows, [{ a: "x, y", b: 'l1\nl2 "q"' }]);
});

test("parseTexts keeps the body exactly, strips only BOM and CR", () => {
  const t = parseTexts(texts({ code: "T-V1", title: "عنوان", date: "2030-01-01", conds: ["أ", "ب"] }));
  assert.equal(t.title, "عنوان");
  assert.equal(t.code, "T-V1");
  assert.equal(t.date, "2030-01-01");
  assert.deepEqual(t.conditions, ["أ", "ب"]);
  assert.equal(t.sections.Facebook, FB_TEXT);
  assert.ok(!t.sections.Facebook.includes("\r"));
  assert.equal(normalize("﻿a\r\nb"), "a\nb");
});

test("slides are ordered numerically, a video post carries only the video", () => {
  const f = fixture();
  const pack = readPack(f.dir);
  const plan = buildPlan(pack);
  const slides = plan.items.find((i) => i.code === "T-C1");
  assert.deepEqual(slides.attach.map((m) => m.key), [
    "balqalam/social/2030-01/t-c1/01.png",
    "balqalam/social/2030-01/t-c1/02.png",
    "balqalam/social/2030-01/t-c1/03.png",
  ]);
  const video = plan.items.find((i) => i.code === "T-V1");
  assert.deepEqual(video.attach.map((m) => m.key), ["balqalam/video/reel/sample/sd-ar/fb-9x16.mp4"]);
  assert.ok(video.media.some((m) => m.role === "cover" && m.key.endsWith("fb-9x16-cover.jpg")));
});

test("dates, holds, conditions and fail-closed on an unclassified warning", () => {
  const plan = buildPlan(readPack(fixture().dir));
  const by = Object.fromEntries(plan.items.map((i) => [i.code, i]));
  assert.equal(by["T-V1"].date, "2030-01-09");
  assert.equal(by["T-V1"].originalDate, "2030-01-01");
  assert.equal(by["T-H1"].status, "held");
  assert.equal(by["T-C2"].status, "conditional");
  assert.equal(by["T-U1"].status, "unclassified");
  assert.deepEqual(plan.importable.map((i) => i.code), ["T-C1", "T-V1"]); // date order, no conditional/held/unclassified
  const withCond = buildPlan(readPack(fixture().dir), { includeConditional: true });
  assert.ok(withCond.importable.some((i) => i.code === "T-C2"));
  assert.ok(!withCond.importable.some((i) => i.code === "T-U1"));
  assert.ok(!plan.importable.some((i) => !i.hasFacebook));
});

test("an override key that matches no post is an error", () => {
  const f = fixture();
  writeFileSync(f.ovPath, JSON.stringify({ ...f.ov, posts: { "NOPE-1": { date: "2030-02-01" } } }));
  assert.throws(() => readPack(f.dir), /NOPE-1/);
});

test("import refuses without --wa and replaces the placeholder with it", () => {
  const plan = buildPlan(readPack(fixture().dir));
  const ctx = { brand: "balqalam", requestedBy: "who@example.org", month: "m" };
  assert.throws(() => renderRows(plan, { ...ctx, wa: undefined }), /--wa/);
  assert.throws(() => checkWa("+123"), /digits/);
  const rows = renderRows(plan, { ...ctx, wa: "966500000000" });
  for (const r of rows) {
    assert.ok(!r.ar.includes("{{"));
    assert.ok(r.ar.includes("966500000000"));
    assert.equal(r.en, null);
  }
});

test("brief starts with the date, weekday, title and the tracking code", () => {
  const b = buildBrief({ date: "2030-01-09", time: "20:30", title: "عنوان", fbCode: "T-V1-FB", reason: null, status: "ready" });
  assert.match(b.split("\n")[0], /^2030-01-09 \(.+\) · عنوان · \[T-V1-FB\]$/);
});

test("import is idempotent on the tracking code and orders createdAt by date", async () => {
  const plan = buildPlan(readPack(fixture().dir));
  const rows = renderRows(plan, { wa: "966500000000", brand: "balqalam", requestedBy: "who@example.org", month: "m" });
  const db = [];
  const sql = async (strings, ...v) => {
    const text = strings.join("?");
    if (text.includes("SELECT")) return db.filter((r) => r.brief.includes(v[1].replaceAll("%", "").replaceAll("\\", ""))).map((r) => ({ id: r.id }));
    db.push({ id: v[0], brand: v[1], brief: v[2], requestedBy: v[3], ar: v[4], en: v[5], mediaUrls: v[7], createdAt: v[9] });
    return [];
  };
  const dry = await importRows(rows, { sql, dry: true, log: () => {} });
  assert.deepEqual(dry, { queued: 2, skipped: 0 });
  assert.equal(db.length, 0);
  assert.deepEqual(await importRows(rows, { sql, log: () => {} }), { queued: 2, skipped: 0 });
  assert.deepEqual(await importRows(rows, { sql, log: () => {} }), { queued: 0, skipped: 2 });
  assert.equal(db.length, 2);
  assert.ok(db[0].createdAt < db[1].createdAt);
  assert.match(db[0].brief, /T-C1-FB/);
  assert.equal(db[0].en, null);
  assert.equal(db[0].requestedBy, "who@example.org");
});

test("the key allowlist refuses promo/ and anything off pattern", () => {
  assert.ok(allowedKey("balqalam/video/reel/sample/sd-ar/fb-9x16.mp4"));
  assert.ok(allowedKey("balqalam/social/2030-01/t-c1/01.png"));
  assert.ok(!allowedKey("balqalam/promo/balqalam-promo-ar.mp4"));
  assert.ok(!allowedKey("balqalam/promo/x/01.png"));
  assert.ok(!allowedKey("hogwarts/ar/page.png"));
  assert.ok(!allowedKey("balqalam/social/2030-01/شريحة/01.png"));
  const post = { folder: "/x", code: "T-C1", folderName: "f", files: { videos: [], cover: null, images: ["a.png"], pdfs: [] }, fbRow: null };
  assert.throws(() => mediaKeys(post, "../promo"), /allowlist/);
});

test("upload skips identical, stops on a different object, never overwrites", () => {
  const plan = buildPlan(readPack(fixture().dir));
  const puts = [];
  const none = { head: () => null, put: (...a) => puts.push(a) };
  const rows = uploadAll(plan, { s3: none, log: () => {} });
  assert.ok(rows.length > 0 && rows.every((r) => r.action === "upload"));
  assert.equal(puts.length, rows.length);
  assert.ok(!rows.some((r) => r.key.includes("t-h1")), "held post is not uploaded");
  assert.ok(rows.some((r) => r.key.includes("t-s1")), "non-held, non-Facebook post is uploaded");

  const same = { head: (k) => { const r = rows.find((x) => x.key === k); return { size: r.size, etag: "", sha256: r.sha256 }; }, put: () => assert.fail("must not put") };
  assert.ok(uploadAll(plan, { s3: same, log: () => {} }).every((r) => r.action.startsWith("skip")));

  const other = { head: () => ({ size: 1, etag: "x", sha256: "y" }), put: () => assert.fail("must not put") };
  assert.throws(() => uploadAll(plan, { s3: other, log: () => {} }), /STOP/);
  const dry = uploadAll(plan, { dry: true, s3: { head: () => null, put: () => assert.fail("dry") }, log: () => {} });
  assert.equal(dry.length, rows.length);
});

test("the manifest carries every platform, codes and cdn urls", () => {
  const pack = readPack(fixture().dir);
  const plan = buildPlan(pack);
  const m = buildManifest(plan, pack, []);
  const v = m.posts.find((p) => p.code === "T-V1");
  assert.equal(v.date, "2030-01-09");
  assert.equal(v.platforms.LinkedIn.text, "نص لينكدإن");
  assert.equal(v.platforms.Facebook.trackingCode, "T-V1-FB");
  assert.ok(v.media[0].url.startsWith("https://cdn.databayt.org/balqalam/"));
});

test("planned dates read as Africa/Khartoum (UTC+2)", () => {
  assert.equal(khartoumInstant("2030-01-09", "20:30").toISOString(), "2030-01-09T18:30:00.000Z");
  assert.equal(khartoumInstant("2030-01-09", "00:15").toISOString(), "2030-01-08T22:15:00.000Z");
  assert.equal(khartoumInstant("2030-02-30", "20:30"), null);
  assert.equal(khartoumInstant("2030-01-09", "24:00"), null);
  assert.equal(khartoumInstant(undefined, "20:30"), null);
});

test("import writes plannedFor, and dates fills only answered rows still without it", async () => {
  const plan = buildPlan(readPack(fixture().dir));
  const rows = renderRows(plan, { wa: "966500000000", brand: "balqalam", requestedBy: "who@example.org", month: "m" });
  assert.ok(rows.every((r) => r.plannedFor instanceof Date));
  assert.equal(rows[0].plannedFor.toISOString(), khartoumInstant(rows[0].i.date, rows[0].i.time).toISOString());

  const inserted = [];
  const insertSql = async (strings, ...v) => {
    if (strings.join("?").includes("SELECT")) return [];
    inserted.push(v);
    return [];
  };
  await importRows(rows, { sql: insertSql, log: () => {} });
  // UTC text, never a Date: the driver would write it in this computer's local time.
  assert.equal(inserted[0][10], rows[0].plannedFor.toISOString().slice(0, -1));

  // dates: first row answered without a date, second consumed, third not imported
  const [a, b] = plan.importable;
  const store = [
    { id: "r1", brief: `x [${a.fbCode}]`, status: "answered", plannedFor: null },
    { id: "r2", brief: `x [${b.fbCode}]`, status: "consumed", plannedFor: null },
  ];
  const updates = [];
  const sql = async (strings, ...v) => {
    const text = strings.join("?");
    if (text.includes("SELECT")) {
      const code = v[1].replaceAll("%", "").replaceAll("[", "").replaceAll("]", "").replaceAll("\\", "");
      return store.filter((r) => r.brief.includes(code));
    }
    updates.push({ text, v });
    return [];
  };
  const dry = await fillDates(plan, { brand: "balqalam", sql, dry: true, log: () => {} });
  assert.equal(updates.length, 0);
  assert.deepEqual(dry, { filled: 1, unchanged: 0, skipped: 1, missing: 0 });
  const real = await fillDates(plan, { brand: "balqalam", sql, log: () => {} });
  assert.deepEqual(real, { filled: 1, unchanged: 0, skipped: 1, missing: 0 });
  assert.equal(updates.length, 1);
  assert.match(updates[0].text, /status" = 'answered'/);
  assert.equal(updates[0].v[0], khartoumInstant(a.date, a.time).toISOString().slice(0, -1));
  assert.equal(updates[0].v[1], "r1");
});

function englishFixture(over = {}) {
  const root = mkdtempSync(join(tmpdir(), "pack-en-"));
  const dir = join(root, "x", "top");
  const mk = (name, files, { code, title, date, warn = "" }) => {
    const f = join(dir, "1- Posts", name);
    mkdirSync(f, { recursive: true });
    for (const n of files) writeFileSync(join(f, n), n);
    writeFileSync(
      join(f, "Copy.txt"),
      `${title}\nTuesday ${date} · 20:30 Sudan time (CAT)\nFormat: x\nPlatforms: Facebook, LinkedIn\nTracking code: ${code}\nAudience: y\n${warn}\nSources:\n- A source: one\n\n===== Facebook =====\nFirst line\n\nWrite to {{WHATSAPP_NUMBER}}\n\n===== LinkedIn =====\nText\n`,
    );
  };
  mk("01 - 01 Jan - Film", ["Film.mp4", "Video cover.jpg"], { code: "EN-T-V1", title: "Film", date: "2030-01-01" });
  mk("02 - 03 Jan - Slides", ["Slide 02.png", "Slide 01.png", "LinkedIn version.pdf"], { code: "EN-T-C1", title: "Slides", date: "2030-01-03" });
  mk("03 - 04 Jan - Held", ["Design.png"], { code: "EN-T-H1", title: "Held", date: "2030-01-04", warn: "\n⚠️ Do not post until:\n- Someone agrees\n" });
  const head = ["Date", "Platform", "Copy", "Media", "Tracking code"];
  const rows = [
    ["2030-01-01", "Facebook", "First line\n\nWrite to {{WHATSAPP_NUMBER}}", "v1-sample-en.mp4", "EN-T-V1-FB"],
    ["2030-01-03", "Facebook", "First line\n\nWrite to {{WHATSAPP_NUMBER}}", "2 slides", "EN-T-C1-FB"],
  ];
  writeFileSync(join(dir, "2- Schedule.csv"), [head, ...rows].map((r) => r.map(q).join(",")).join("\n"));
  writeFileSync(
    join(root, "overrides.json"),
    JSON.stringify({ pack: "t-en", brand: "balqalam", month: "2030-01", lang: "en", undated: true, posts: { "EN-T-H1": { hold: "consent", ...over } } }),
  );
  return dir;
}

test("an English pack is read with its own names and filed under sd-en", () => {
  const { items, importable } = buildPlan(readPack(englishFixture()));
  assert.deepEqual(importable.map((i) => i.fbCode), ["EN-T-V1-FB", "EN-T-C1-FB"]);
  assert.deepEqual(importable.flatMap((i) => i.notes), []);
  assert.deepEqual(items[0].media.map((m) => [m.role, m.key]), [
    ["video", "balqalam/video/reel/sample/sd-en/fb-9x16.mp4"],
    ["cover", "balqalam/video/reel/sample/sd-en/fb-9x16-cover.jpg"],
  ]);
  assert.deepEqual(items[1].attach.map((m) => m.name), ["Slide 01.png", "Slide 02.png"]);
  assert.deepEqual(items[2].conditions, ["Someone agrees"]);
});

test("an undated English row has en text, no ar, no date, and dates leaves it alone", async () => {
  const plan = buildPlan(readPack(englishFixture()));
  const rows = renderRows(plan, { wa: "966500000000", brand: "balqalam", requestedBy: "who@example.org", month: "m" });
  const inserted = [];
  const sql = async (strings, ...v) => {
    if (!strings.join("?").includes("SELECT")) inserted.push(v);
    return [];
  };
  await importRows(rows, { sql, log: () => {} });
  assert.equal(inserted.length, 2);
  for (const v of inserted) {
    assert.equal(v[4], null);
    assert.equal(v[5], "First line\n\nWrite to 966500000000");
    assert.equal(v[10], null);
    assert.doesNotMatch(v[2], /2030|20:30/);
  }
  const never = async () => assert.fail("dates must not touch an undated pack");
  assert.equal((await fillDates(plan, { brand: "balqalam", sql: never, log: () => {} })).filled, 0);
});

test("a held post goes to the CDN only when overrides say upload, and never to the queue", () => {
  const keys = (over) => {
    const plan = buildPlan(readPack(englishFixture(over)));
    assert.ok(!plan.importable.some((i) => i.code === "EN-T-H1"));
    return uploadAll(plan, { dry: true, s3: { head: () => null }, log: () => {} }).map((r) => r.key);
  };
  assert.ok(!keys({}).some((k) => k.includes("en-t-h1")));
  assert.ok(keys({ upload: true }).includes("balqalam/social/2030-01/en-t-h1/01.png"));
});

test("an unknown lang is refused", () => {
  const dir = englishFixture();
  writeFileSync(join(dir, "overrides.json"), JSON.stringify({ lang: "fr" }));
  assert.throws(() => readPack(dir), /must be ar or en/);
});

test("every uploaded PNG gets a jpeg sibling for Instagram", async () => {
  const { ensureJpegSiblings } = await import("./social-pack.mjs");
  const puts = [];
  const s3 = { head: (k) => (k.endsWith("02.jpg") ? { size: 1 } : null), put: (k, f, t) => puts.push([k, t]) };
  const rows = [
    { key: "balqalam/social/x/01.png", src: "/a/01.png" },
    { key: "balqalam/social/x/02.png", src: "/a/02.png" },
    { key: "balqalam/video/x/fb.mp4", src: "/a/fb.mp4" },
  ];
  const jpg = join(mkdtempSync(join(tmpdir(), "sp-")), "x.jpg");
  writeFileSync(jpg, "jpeg");
  const out = ensureJpegSiblings(rows, { s3, log: () => {}, convert: () => jpg });
  assert.deepEqual(out.map((r) => r.key), ["balqalam/social/x/01.jpg"]);
  assert.deepEqual(puts, [["balqalam/social/x/01.jpg", "image/jpeg"]]);
});
