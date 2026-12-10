// The craft bar, executed — the .mjs half.
//
// A deliberate MIRROR of src/lib/craft.ts: a plain .mjs cannot import TS, the
// same constraint that produced rotation.ts and brand-kit.mjs. Both read
// content/social/craft-rules.json, so the DATA cannot drift; only the assembly
// can, and src/lib/__tests__/craft.test.ts pins the two together by running the
// same inputs through both and demanding identical findings.
//
// This is the copy the drain and social-drafts.mjs use, which makes it the one
// that actually gates a draft before a human ever sees it.
//
// Keep the two in lockstep line by line. Every divergence here is a draft that
// passes on one side and fails on the other.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const rulesPath = join(here, "..", "..", "content", "social", "craft-rules.json");
const rules = JSON.parse(readFileSync(rulesPath, "utf8"));

const ABSOLUTE_URL = /https?:\/\/[^\s<>"')\]]+[^\s<>"')\].,;:!?]/g;
const SCHEMELESS_URL =
  /(?:^|[\s(])((?:[a-z0-9-]+\.)+(?:org|com|net|io|app|dev|co|sa|sd|ae)(?:\/[^\s]*)?)/gi;
const EMOJI = /\p{Extended_Pictographic}/gu;
const HAS_EMOJI = /\p{Extended_Pictographic}/u;
const BULLET_LINE = /^\s*(?:[-*•–—]|\d+[.)])\s+/;
const ARABIC_INDIC_DIGIT = /[٠-٩۰-۹]/;
const ARABIC_LETTER = /^[ء-ي]$/;
const LATIN_WORD = /^[A-Za-z][A-Za-z0-9'’-]*$/;
const NUMBER_TOKEN = /\d+(?:[.,]\d+)?%?/g;

function firstLine(text) {
  for (const line of text.split(/\r?\n/)) {
    if (line.trim()) return line.trim();
  }
  return "";
}

function countMatches(text, pattern) {
  return (text.match(pattern) ?? []).length;
}

function stripAbsolute(text) {
  return text.replace(ABSOLUTE_URL, " ");
}

const WA_ME_URL = /(?:^|[\s(])wa\.me\/[^\s]*/gi;
const FEED_CAPTION_MAX = 300;
const FEED_HOOK_MAX = 125;

function hasUrl(text) {
  const fresh = (re) => new RegExp(re.source, re.flags);
  return (
    fresh(ABSOLUTE_URL).test(text) ||
    fresh(SCHEMELESS_URL).test(text) ||
    fresh(WA_ME_URL).test(text)
  );
}

function stripLinks(text) {
  return stripAbsolute(text).replace(SCHEMELESS_URL, " ");
}

/**
 * Arabic-Indic (٠-٩) and Persian (۰-۹) digits folded to Latin — for the
 * invented-number guard, and nowhere else.
 *
 * That guard is a set difference over NUMBER_TOKEN, which is `\d`: Latin only.
 * Briefs are written Arabic-first and naturally carry ٣, while copy.mdx mandates
 * Latin digits in the copy — a pairing that was unsatisfiable until this fold.
 * Cite the brief's ٣ as "3" and invented-number fired, because the brief's own
 * digits were never tokenized and the allowed-set came back empty; cite it as
 * "٣" and arabic-indic-digits fired instead. Every Arabic brief carrying a
 * figure was therefore unanswerable without --craft-override.
 *
 * Deliberately NOT applied to the arabic-indic-digits check, which must keep
 * seeing raw text — catching ٣ in shipped copy is that rule's whole job.
 */
function latinizeDigits(text) {
  return text.replace(/[٠-٩۰-۹]/g, (d) => {
    const code = d.charCodeAt(0);
    return String(code >= 0x06f0 ? code - 0x06f0 : code - 0x0660);
  });
}

function sentences(text) {
  return text
    .split(/[.!?؟]+\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function lengthRanks(parts) {
  return parts
    .map((s, i) => ({ i, n: s.length }))
    .sort((a, b) => a.n - b.n || a.i - b.i)
    .map((x) => x.i);
}

export function checkCraft(input) {
  const ar = (input.ar ?? "").trim();
  const en = (input.en ?? "").trim();
  const out = [];
  const add = (rule, reason, check, severity, message) =>
    out.push({ rule, reason, check, severity, message });

  const L = rules.limits;

  // ── Length ──────────────────────────────────────────────────────
  const min = input.channel === "x" ? L.arMinCharsShortForm : L.arMinChars;
  if (ar.length < min) {
    add(
      "length-short",
      "length",
      null,
      "fail",
      `Arabic is ${ar.length} chars; the floor is ${min}.`,
    );
  } else if (ar.length > L.arMaxChars) {
    add(
      "length-long",
      "length",
      2,
      "fail",
      `Arabic is ${ar.length} chars; the ceiling is ${L.arMaxChars} — over it means check 2 already failed.`,
    );
  }

  // ── Check 1: the hook ───────────────────────────────────────────
  const head = firstLine(ar);
  const headWords = head.split(/\s+/).filter(Boolean).length;
  if (headWords > L.hookMaxWords) {
    add(
      "hook-length",
      "hook",
      1,
      "fail",
      `First line is ${headWords} words; the ceiling is ${L.hookMaxWords}.`,
    );
  }
  const headEn = firstLine(en);
  const brandNames = input.brand
    ? (rules.brandOpenerNames[input.brand] ?? [])
    : [];
  for (const bad of [...rules.openerBans.ar, ...brandNames]) {
    if (head.startsWith(bad)) {
      add(
        "hook-opener",
        "hook",
        1,
        "fail",
        `Arabic opens with "${bad}" — never the brand name or نحن.`,
      );
    }
  }
  for (const bad of [...rules.openerBans.en, ...brandNames]) {
    if (headEn.toLowerCase().startsWith(bad.toLowerCase())) {
      add("hook-opener", "hook", 1, "fail", `English opens with "${bad}".`);
    }
  }

  // ── Check 2: one idea — the bulleted-list failure signature ─────
  const bullets = ar.split(/\r?\n/).filter((l) => BULLET_LINE.test(l)).length;
  if (bullets > L.maxBullets) {
    add(
      "bullets",
      "two-posts",
      2,
      "fail",
      `${bullets} bullet lines; ${L.maxBullets} is the ceiling and only when each is a step in one process.`,
    );
  }

  // ── Facebook / Instagram caption shape (advice, never a refusal) ─
  if (input.channel === "facebook" || input.channel === "instagram") {
    if (ar.length > FEED_CAPTION_MAX) {
      add(
        "caption-long",
        "length",
        null,
        "warn",
        `Caption is ${ar.length} chars; over ${FEED_CAPTION_MAX} gets cut behind "see more" on ${input.channel}.`,
      );
    }
    const hook = ar.split(/\r?\n/)[0]?.trim() ?? "";
    if (hook.length > FEED_HOOK_MAX) {
      add(
        "hook-too-long-for-feed",
        "hook",
        1,
        "warn",
        `First line is ${hook.length} chars; the feed shows about ${FEED_HOOK_MAX} before "see more".`,
      );
    }
    if (hasUrl(ar)) {
      add(
        "link-in-feed-caption",
        "cta",
        6,
        "warn",
        `A link in a ${input.channel} caption — links go in the comment or the Page button, not the post (the sender strips them).`,
      );
    }
  }

  // ── Check 7: portability — hashtags, emoji, punctuation ─────────
  const caps = rules.channelHashtagCaps;
  const cap =
    input.channel && input.channel in caps ? caps[input.channel] : L.maxHashtags;
  const tags = countMatches(ar, /#\S+/g) + countMatches(en, /#\S+/g);
  if (tags > cap) {
    add(
      "hashtags",
      "other",
      7,
      "fail",
      cap === 0
        ? `${tags} hashtags, and ${input.channel} takes none.`
        : `${tags} hashtags; the ceiling is ${cap}.`,
    );
  }

  for (const [label, text] of [
    ["Arabic", ar],
    ["English", en],
  ]) {
    if (!text) continue;
    if (HAS_EMOJI.test(firstLine(text))) {
      add(
        "emoji-first-line",
        "other",
        7,
        "fail",
        `Emoji in the first line of the ${label}.`,
      );
    }
    const emoji = countMatches(text, EMOJI);
    if (emoji > L.maxEmoji) {
      add(
        "emoji-count",
        "other",
        7,
        "fail",
        `${emoji} emoji in the ${label}; ${L.maxEmoji} is the ceiling.`,
      );
    }
    for (const line of text.split(/\r?\n/)) {
      const t = line.trim();
      if (t && HAS_EMOJI.test(t.slice(0, 2)) && t.length > 2) {
        add(
          "emoji-bullet",
          "other",
          7,
          "fail",
          `A line starts with an emoji — never a bullet marker.`,
        );
        break;
      }
    }
    if (/[!！]/.test(text)) {
      add(
        "exclamation",
        "register",
        null,
        "fail",
        `An exclamation mark in the ${label}.`,
      );
    }
    const q = countMatches(text, /[?؟]/g);
    if (q > L.maxQuestionMarks) {
      add(
        "question-marks",
        "register",
        null,
        "fail",
        `${q} question marks in the ${label}; ${L.maxQuestionMarks} is the ceiling.`,
      );
    }
  }

  // ── The wordlist ───────────────────────────────────────────────
  for (const { term, use } of rules.wordlist.ar) {
    if (ar.includes(term)) {
      add("wordlist-ar", "register", null, "fail", `"${term}" → ${use}`);
    }
  }
  const enLower = en.toLowerCase();
  for (const { term, use } of rules.wordlist.en) {
    if (enLower.includes(term.toLowerCase())) {
      add("wordlist-en", "register", null, "fail", `"${term}" → ${use}`);
    }
  }
  for (const { term, use } of rules.wordlist.enConditional) {
    if (enLower.includes(term.toLowerCase())) {
      add(
        "wordlist-en-conditional",
        "register",
        null,
        "warn",
        `"${term}" → ${use}`,
      );
    }
  }
  // ── An offer that has ended ────────────────────────────────────
  // Fails whatever the brief says: the old offer was in the briefs too.
  const retired =
    input.brand === "balqalam" ? rules.retiredOffers.balqalam : [];
  for (const { term, use } of retired) {
    if (ar.includes(term) || enLower.includes(term.toLowerCase())) {
      add(
        "retired-offer",
        "untrue",
        null,
        "fail",
        `"${term}" is an offer that has ended → ${use}`,
      );
    }
  }
  for (const term of rules.engineeringAr.terms) {
    if (ar.includes(term)) {
      add(
        "engineering-ar",
        "register",
        null,
        "fail",
        `Engineering vocabulary in Arabic: "${term}".`,
      );
    }
  }

  // ── The register ladder ────────────────────────────────────────
  for (const term of rules.passiveAr.fail) {
    if (ar.includes(term)) {
      add(
        "passive-ar",
        "register",
        null,
        "fail",
        `"${term.trim()} + مصدر" → the active verb (يرسل النظام).`,
      );
    }
  }
  for (const term of rules.passiveAr.warn) {
    if (ar.includes(term)) {
      add("rung1-ar", "register", null, "warn", `Rung-1 marker: "${term}".`);
    }
  }

  // ── Script and typography ──────────────────────────────────────
  if (ARABIC_INDIC_DIGIT.test(ar)) {
    add(
      "arabic-indic-digits",
      "other",
      null,
      "fail",
      "Arabic-Indic digits — copy.mdx sets Latin digits (1, 2, 3).",
    );
  }
  const tokens = stripLinks(ar).split(/\s+/).filter(Boolean);
  let run = 0;
  for (const t of tokens) {
    run = ARABIC_LETTER.test(t) ? run + 1 : 0;
    if (run >= 3) {
      add(
        "arabic-letter-spacing",
        "other",
        null,
        "fail",
        "Letter-spaced Arabic — it is a connected script.",
      );
      break;
    }
  }
  const latin = tokens.filter(
    (t) =>
      !t.startsWith("@") &&
      !t.startsWith("#") &&
      LATIN_WORD.test(t) &&
      t.length > 1,
  );
  if (latin.length) {
    add(
      "latin-token-in-arabic",
      "other",
      null,
      "warn",
      `Latin token(s) in Arabic prose: ${latin.slice(0, 3).join(", ")} — transliterate the brand name (في هوجورتس); keep Latin for handles, links, hashtags.`,
    );
  }

  // ── Check 6: the CTA ───────────────────────────────────────────
  const links = ar.match(ABSOLUTE_URL) ?? [];
  if (links.length > L.maxLinks) {
    add(
      "cta-two-asks",
      "cta",
      6,
      "fail",
      `${links.length} links — one verb, one destination.`,
    );
  }
  const scheme = new RegExp(SCHEMELESS_URL.source, "gi");
  for (const m of stripAbsolute(ar).matchAll(scheme)) {
    add(
      "cta-not-absolute",
      "cta",
      6,
      "fail",
      `"${m[1]}" has no scheme — applyUtm only tags absolute URLs, so it would ship untagged.`,
    );
  }
  if (links.length === 1 && ar.length > 0) {
    const at = ar.lastIndexOf(links[0]);
    if (at < ar.length * (1 - L.ctaLastFraction)) {
      add(
        "cta-position",
        "cta",
        6,
        "warn",
        "The link is not in the closing fifth — one verb, one destination, last.",
      );
    }
  }

  // ── The invented-number guard ──────────────────────────────────
  if (input.allowedFrom !== undefined) {
    const allowed = new Set(
      latinizeDigits(stripLinks(input.allowedFrom)).match(NUMBER_TOKEN) ?? [],
    );
    const seen = new Set();
    for (const text of [ar, en]) {
      for (const n of latinizeDigits(stripLinks(text)).match(NUMBER_TOKEN) ??
        []) {
        if (!allowed.has(n) && !seen.has(n)) {
          seen.add(n);
          add(
            "invented-number",
            "untrue",
            null,
            "fail",
            `"${n}" is not in the brief.`,
          );
        }
      }
    }
  }

  // ── Check 3: specificity ───────────────────────────────────────
  // Per brand — see the .ts twin for why. Kept byte-parallel.
  const preferred = [
    ...rules.preferredAr.shared,
    ...(input.brand ? (rules.preferredAr.byBrand[input.brand] ?? []) : []),
  ];
  if (ar && preferred.length > 0 && !preferred.some((t) => ar.includes(t))) {
    add(
      "specificity",
      "other",
      3,
      "warn",
      `No object a reader can see — none of this brand's register vocabulary (${preferred
        .slice(-5)
        .join(", ")}) is present.`,
    );
  }

  // ── Check 5: sibling ───────────────────────────────────────────
  if (ar && en) {
    const a = sentences(ar);
    const e = sentences(en);
    if (a.length > 1 && a.length === e.length) {
      const ra = lengthRanks(a).join(",");
      const re = lengthRanks(e).join(",");
      if (ra === re) {
        add(
          "sibling",
          "other",
          5,
          "warn",
          `Arabic and English have the same ${a.length} sentences in the same length order — one reads as a translation of the other.`,
        );
      }
    }
  }

  return out;
}

export function craftFailures(_findings) {
  // GATE OFF (2026-08-24, Abdout's call) — the .mjs half of the same override.
  // Kept byte-parallel with src/lib/craft.ts because craft.test.ts pins the two
  // implementations together; if one blocks and the other does not, a draft
  // passes on the CLI and fails in the app.
  //
  // checkCraft still runs and every finding is still printed. Only the refusal
  // is gone. Restore by putting back:
  //   return findings.filter((f) => f.severity === "fail");
  return [];
}

export function formatCraft(findings) {
  if (!findings.length) return "craft: clean";
  return findings
    .map((f) => {
      const where = f.check === null ? f.rule : `check ${f.check} · ${f.rule}`;
      return `${f.severity === "fail" ? "FAIL" : "warn"}  ${where} — ${f.message}`;
    })
    .join("\n");
}
