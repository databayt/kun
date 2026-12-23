#!/usr/bin/env node
// public-guard.mjs — may this text go on a PUBLIC GitHub issue?
//
//   import { refusePublic } from "./lib/public-guard.mjs"
//   refusePublic({ title, body })   // null = fine, else one short sentence saying what was found
//   node .claude/scripts/lib/public-guard.mjs --test
//
// databayt/kun is public. Phone numbers, private emails, quoted chats, keys and commission terms
// must never land there; clients are named by their CRM record id only (twenty:<type>:<uuid>).
// The reason never echoes the value: it is masked to its first and last two characters.
// Zero dependencies.

import path from "node:path"
import { fileURLToPath } from "node:url"

const SELF = fileURLToPath(import.meta.url)

export const CRM_ID = /^twenty:[a-z][a-zA-Z]*:[0-9a-f-]{8,}$/
export const COMMISSION = /commission|revenue[\s-]*share|% of (?:the )?(?:first[- ]year )?revenue|عمولة|عمولات|حصة من الإيرادات/i
const OK_DOMAINS = new Set(["databayt.org", "users.noreply.github.com"])

const mask = (s) => {
  const v = String(s).trim()
  return v.length <= 6 ? "***" : `${v.slice(0, 2)}…${v.slice(-2)}`
}

// What is allowed to look like a number or a secret: CRM ids, UUIDs, hashes. Cut out before scanning.
function allowed(text) {
  return text
    .replace(/\bfp=[0-9a-f]{12}(?![0-9a-f])/g, " ") // the kun marker's own hash can be all digits
    .replace(/twenty:[a-z][a-zA-Z]*:[0-9a-f-]{8,}/g, " ")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, " ")
    .replace(/\b(?=[0-9a-f]*[a-f])[0-9a-f]{7,64}\b/gi, " ")
}

const digits = (s) => s.replace(/\D/g, "").length

// What a key or a password looks like: refused on a public issue, cut out of private work that another agent reads.
const SECRETS = [
  /\bgh[po]_[A-Za-z0-9]{20,}/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/,
  /\bsk-[A-Za-z0-9_-]{20,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b\w*(?:_KEY|_TOKEN|_SECRET|PASSWORD)\s*=\s*\S{12,}/i,
]

/** The text with every key and password cut out: private work that runs on another agent than Claude goes without them. */
export const maskKeys = (text) => SECRETS.reduce((t, re) => t.replace(new RegExp(re.source.replace("PRIVATE KEY-----", "PRIVATE KEY-----[\\s\\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)"), re.flags.includes("i") ? "gi" : "g"), "[redacted]"), String(text ?? ""))

// The text with phone numbers and private emails cut to a mask. Names cannot be found by a rule, so they are NOT masked here.
// Anything else the guard refuses (a key, a quoted chat, commission terms) is left as it is and still refused.
export function maskPublic(text) {
  const kept = []
  // CRM ids, UUIDs and hashes hold long digit runs: they are set aside, then put back.
  const held = String(text ?? "").replace(/\bfp=[0-9a-f]{12}(?![0-9a-f])|twenty:[a-z][a-zA-Z]*:[0-9a-f-]{8,}|\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b|\b(?=[0-9a-f]*[a-f])[0-9a-f]{7,64}\b/gi, (m) => `\u0000${String.fromCharCode(0xe000 + kept.push(m) - 1)}\u0000`)
  return held
    .replace(/[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)/g, (m, d) => (OK_DOMAINS.has(d.toLowerCase()) ? m : "[email]"))
    .replace(/\+\d[\d\s().-]{6,}\d/g, (m) => (digits(m) >= 8 ? "[phone]" : m))
    .replace(/(?<![\w.:/#-])(?:\d{9,}|0\d{1,3}[ -]\d{3,4}[ -]\d{3,4})(?![\w])/g, "[phone]")
    .replace(/\u0000(.)\u0000/g, (_, c) => kept[c.charCodeAt(0) - 0xe000])
}

export function refusePublic({ title = "", body = "" } = {}) {
  const raw = `${title ?? ""}\n${body ?? ""}`
  const text = allowed(raw)

  // secrets first: the worst leak
  for (const re of SECRETS) {
    const m = re.exec(text)
    if (m) return `It looks like a secret or key (${mask(m[0])}); keep it off a public issue.`
  }

  const mails = text.matchAll(/[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)/g)
  for (const m of mails) {
    if (!OK_DOMAINS.has(m[1].toLowerCase())) return `It has an email address (${mask(m[0])}); only databayt.org addresses may be public.`
  }

  for (const m of text.matchAll(/\+\d[\d\s().-]{6,}\d/g)) {
    if (digits(m[0]) >= 8) return `It has a phone number (${mask(m[0])}); name the person by CRM id instead.`
  }
  const local = /(?<![\w.:/#-])(?:\d{9,}|0\d{1,3}[ -]\d{3,4}[ -]\d{3,4})(?![\w])/.exec(text)
  if (local) return `It has a phone number (${mask(local[0])}); name the person by CRM id instead.`

  const lines = raw.split("\n")
  if (lines.filter((l) => /^\s*>/.test(l)).length >= 2) return "It quotes a chat message (a blockquote); summarise it in your own words."
  const stamp = /^\s*(?:\[\d{1,2}\/\d{1,2}\/\d{2,4},?\s+\d{1,2}:\d{2}[^\]]*\]|\d{1,2}\/\d{1,2}\/\d{2,4},?\s+\d{1,2}:\d{2}\s+-\s)/m
  if (stamp.test(raw)) return "It quotes a chat message (a WhatsApp-style timestamp); summarise it in your own words."

  const c = COMMISSION.exec(raw)
  if (c) return `It mentions commission terms ("${mask(c[0])}"); those stay in the private repo.`
  return null
}

function runTests() {
  let pass = 0
  const fails = []
  const t = (name, fn) => {
    try {
      fn()
      pass++
      console.log(`  ok  ${name}`)
    } catch (e) {
      fails.push(name)
      console.log(`  FAIL ${name}: ${e.message}`)
    }
  }
  const ok = (c, m) => {
    if (!c) throw new Error(m)
  }
  const pass_ = (name, body, title = "A title") => t(`passes: ${name}`, () => ok(refusePublic({ title, body }) === null, String(refusePublic({ title, body }))))
  const refuse = (name, body, title = "A title") => t(`refuses: ${name}`, () => ok(typeof refusePublic({ title, body }) === "string", "was allowed"))

  pass_("plain sentence", "Send the follow-up list to the schools.")
  pass_("ISO dates", "Sprint 3 runs 2026-12-06 to 2026-12-19.")
  pass_("issue refs", "After hogwarts#412 and #7, see databayt/kun#201.")
  pass_("sha256 hash", "sha256: 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08")
  pass_("short commit sha", "Fixed in 47319f3.")
  pass_("an all-digit marker fingerprint", "<!-- kun: task=a; fp=864123456779 -->")
  pass_("price", "Quote 24 SAR per student, 6,000 SAR minimum.")
  pass_("CDN link", "See https://cdn.databayt.org/catalog/grade-1/book.pdf for the file.")
  pass_("UUID", "Record 3f2b8c1e-9d4a-4b6e-8a1f-5c7d2e9b0a14 is the school.")
  pass_("CRM id with long digit tail", "crm=twenty:company:3f2b8c1e-9d4a-4b6e-8a1f-123456789012")
  pass_("databayt email", "Ask hi@databayt.org or 12345+abdout@users.noreply.github.com.")
  pass_("one blockquote line", "> a single quoted line is fine")
  pass_("Arabic text", "قائمة المتابعة اليومية للمدارس")
  pass_("the kun block itself", "Sprint 3 · sales · Hogwarts: schools that pay.\n<!-- kun: task=s3-sales-1; repos=; items=; after=; formula=sales.followup.today; weight=2; due=; crm=twenty:company:3f2b8c1e-9d4a-4b6e-8a1f-5c7d2e9b0a14 -->")
  pass_("a dated heading with time", "Meeting on 2026-11-30 at 10:42.")
  pass_("env var name without value", "Set GITHUB_TOKEN in the environment.")

  refuse("international phone", "Call +249 91 234 5678 today.")
  refuse("compact international phone", "WhatsApp +250788123456")
  refuse("local nine-digit run", "Number is 0912345678.")
  refuse("spaced local phone", "Call 0912 345 678.")
  refuse("private email", "Mail ahmed@gmail.com about it.")
  refuse("blockquote of two lines", "> hello\n> how are you")
  refuse("whatsapp bracket stamp", "[12/11/2026, 10:42] Ahmed: ok")
  refuse("whatsapp dash stamp", "12/11/2026, 10:42 - Ahmed: ok")
  refuse("github token", "token ghp_abcdefghijklmnopqrstuvwxyz0123456789")
  refuse("sk key", "key sk-ant-abcdefghijklmnopqrstuvwxyz0123")
  refuse("aws key", "AKIAIOSFODNN7EXAMPLE")
  refuse("private key header", "-----BEGIN RSA PRIVATE KEY-----")
  refuse("name=value secret", "STRIPE_SECRET=abcdefghijklmnop")
  refuse("commission in title", "x", "Agree commission with the broker")
  refuse("arabic commission", "نسبة عمولة ١٠٪")
  refuse("revenue share", "a 10% of the first-year revenue deal")

  t("reason never echoes the value in full", () => {
    const r = refusePublic({ title: "", body: "Call +249 91 234 5678" })
    ok(!r.includes("249 91 234 5678"), r)
  })
  t("mask: phones and private emails go, ids and prices stay, and the result passes", () => {
    const id = "twenty:company:3f2b8c1e-9d4a-4b6e-8a1f-123456789012"
    const out = maskPublic(`Call +249 91 234 5678 or 0912 345 678, mail ahmed@gmail.com, cc hi@databayt.org, ${id}, 6,000 SAR.`)
    ok(out === `Call [phone] or [phone], mail [email], cc hi@databayt.org, ${id}, 6,000 SAR.`, out)
    ok(refusePublic({ title: "", body: out }) === null, "refused after masking")
  })
  t("mask: a key is still refused", () => ok(refusePublic({ body: maskPublic("STRIPE_SECRET=abcdefghijklmnop") }), "was allowed"))
  t("CRM_ID shape", () => {
    ok(CRM_ID.test("twenty:company:3f2b8c1e-9d4a-4b6e-8a1f-5c7d2e9b0a14"), "valid")
    ok(!CRM_ID.test("twenty:Company:abc") && !CRM_ID.test("Acme School"), "invalid")
  })
  console.log(`public-guard: ${pass} passed, ${fails.length} failed`)
  return fails.length === 0
}

if (process.argv[1] && path.resolve(process.argv[1]) === SELF && process.argv.includes("--test")) process.exit(runTests() ? 0 : 1)
