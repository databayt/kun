#!/usr/bin/env node
// team-wa — read the team's WhatsApp group from this Mac's WhatsApp Desktop, read-only.
//
//   node team-wa.mjs find "المدرسة 2.0"        group names + ids only, nothing else
//   node team-wa.mjs use <chat-pk>             remember which group is the team group
//   node team-wa.mjs status                    how many messages since the last read
//   node team-wa.mjs read [--all] [--since YYYY-MM-DD] [--no-advance]
//                                              new messages → transcript + inbox, cursor moves
//   node team-wa.mjs members                   who is in the group (names; phones masked)
//
// The gate (CEO desk, 2026-11-08): this script only READS. Nothing is ever posted from here;
// a post goes out only after Abdout says "send" for that exact draft (captain skill).
// WhatsApp keeps its database open, so we read a snapshot copy. Preferred: the copy KunTeamReader.app
// (team/wa-copy.swift) keeps in snap/ when its snap/health.json is ok and under 15 minutes old — it
// holds the team group only. Otherwise this script takes its own snapshot into snap-own/ (the two
// never overwrite each other). Importable: `loadMessages({ sinceId?, since?, stateDir? })`.
// All data stays in ~/.claude/state/team/ — outside every git repo. Only this generic
// script is committed. Pattern: mkan scripts/wa/chats.ts.

import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, appendFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { DatabaseSync } from "node:sqlite"

const APP = join(homedir(), "Library/Group Containers/group.net.whatsapp.WhatsApp.shared")
const STATE_DEFAULT = process.env.TEAM_STATE_DIR || join(homedir(), ".claude/state/team")
const FRESH_MS = 15 * 60 * 1000
// people.json: { me: "Abdout", "<member jid>": "Display name", logins: { "<member jid>": "<github login>" } }
// (the old shape, names only, still works)
const APPLE_EPOCH = 978_307_200
const TZ = "Africa/Khartoum" // the team's clock (Kigali is the same offset)

const TYPES = { 0: "text", 1: "image", 2: "video", 3: "voice", 4: "contact", 5: "location", 6: "event", 7: "link", 8: "document", 10: "system", 11: "gif", 14: "deleted", 15: "sticker" }

const readJson = (file, empty) => {
  try { return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : empty } catch { return empty }
}
const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined }
const has = (name) => process.argv.includes(name)
const mask = (jid) => { const d = String(jid || "").replace(/@.*/, "").replace(/\D/g, ""); return d ? `…${d.slice(-3)}` : "?" }
const when = (appleSeconds) => new Date((appleSeconds + APPLE_EPOCH) * 1000)
const fmt = (d) => d.toLocaleString("en-GB", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).replace(",", "")
const day = (d) => d.toLocaleDateString("en-CA", { timeZone: TZ })

const paths = (state) => ({
  STATE: state, CONFIG: join(state, "config.json"), CURSOR: join(state, "cursor.json"), PEOPLE: join(state, "people.json"),
})

// The helper's reduced copy, when it is healthy and fresh. Anything else → null.
function helperCopy(state) {
  const db = join(state, "snap", "ChatStorage.sqlite")
  const h = readJson(join(state, "snap", "health.json"), null)
  if (!h || h.ok !== true || !existsSync(db)) return null
  const age = Date.now() - new Date(h.at).getTime()
  return age >= 0 && age < FRESH_MS ? db : null
}

// own = true skips the helper's copy (find / use need every chat, the copy has one group).
function snapshot(state = STATE_DEFAULT, { own = false } = {}) {
  if (!own) {
    const copy = helperCopy(state)
    if (copy) return new DatabaseSync(copy, { readOnly: true })
  }
  const src = join(APP, "ChatStorage.sqlite")
  if (!existsSync(src)) {
    console.error(`No WhatsApp Desktop database at ${APP} — is WhatsApp installed and signed in on this Mac?`)
    process.exit(1)
  }
  const dir = join(state, "snap-own")
  process.once("exit", () => rmSync(dir, { recursive: true, force: true })) // every chat is in this copy: never leave it behind
  mkdirSync(dir, { recursive: true })
  for (const ext of ["", "-wal", "-shm"]) {
    const from = join(APP, "ChatStorage.sqlite" + ext)
    if (existsSync(from)) copyFileSync(from, join(dir, "ChatStorage.sqlite" + ext))
  }
  return new DatabaseSync(join(dir, "ChatStorage.sqlite"), { readOnly: true })
}

function chatPk(P) {
  const pk = Number(arg("--chat") || readJson(P.CONFIG, {}).pk)
  if (!pk) { console.error('No team group set. Run: team-wa.mjs find "<name>" then team-wa.mjs use <pk>'); process.exit(2) }
  return pk
}

// A readable name, or null. Phone-number labels and the encoded ZCONTACTNAME blobs ("+CgAQ…=")
// are not names — a bare number never leaves this script unmasked.
const readable = (s) => {
  const t = String(s || "").replace(/[‎‏‪-‮]/g, "").trim()
  if (!t || /^\+?[\d\s()-]+$/.test(t) || /^\+[A-Za-z0-9+/]+=*$/.test(t)) return null
  return t
}

const digitsOf = (jid) => String(jid || "").replace(/@.*/, "")

function nameBook(db, pk, P) {
  const people = readJson(P.PEOPLE, {})
  const logins = people.logins && typeof people.logins === "object" ? people.logins : {}
  // The name Abdout saved for each person lives on their one-to-one chat row.
  const saved = new Map()
  for (const s of db.prepare("SELECT ZCONTACTJID, ZPARTNERNAME FROM ZWACHATSESSION WHERE ZSESSIONTYPE = 0").all()) saved.set(s.ZCONTACTJID, s.ZPARTNERNAME)
  const push = new Map()
  for (const p of db.prepare("SELECT ZJID, ZPUSHNAME FROM ZWAPROFILEPUSHNAME").all()) if (p.ZPUSHNAME) push.set(p.ZJID, p.ZPUSHNAME)
  const members = new Map()
  const byDigits = new Map() // "<digits>" → member jid, for @mentions
  for (const m of db.prepare("SELECT Z_PK, ZMEMBERJID, ZFIRSTNAME, ZISADMIN, ZISACTIVE FROM ZWAGROUPMEMBER WHERE ZCHATSESSION = ?").all(pk)) {
    members.set(m.Z_PK, m)
    if (m.ZMEMBERJID) byDigits.set(digitsOf(m.ZMEMBERJID), m.ZMEMBERJID)
  }
  const me = people.me || "Abdout"
  const byJid = (jid) => {
    const s = readable(saved.get(jid))
    if (s === "You") return me // WhatsApp labels Abdout's own row "You"
    const named = people[jid]
    return (typeof named === "string" ? named : null) || s || readable(push.get(jid)) || mask(jid)
  }
  const loginOf = (jid) => (jid && (logins[jid] || logins[digitsOf(jid)])) || null
  const myLogin = logins.me || String(me).toLowerCase()
  // "@<digits>" → "@Name" for group members; unknown numbers stay as they are.
  const resolveMentions = (text) => {
    const found = []
    const out = String(text || "").replace(/@(\d{6,})/g, (all, d) => {
      const jid = byDigits.get(d)
      if (!jid) return all
      const l = loginOf(jid); if (l && !found.includes(l)) found.push(l)
      return "@" + byJid(jid)
    })
    return { text: out, logins: found }
  }
  return { members, byJid, me, loginOf, myLogin, resolveMentions }
}

function senderJid(row, book) {
  return book.members.get(row.ZGROUPMEMBER)?.ZMEMBERJID || row.ZFROMJID
}

function senderNamer(db, pk, P, book = nameBook(db, pk, P)) {
  return (row) => (row.ZISFROMME ? book.me : book.byJid(senderJid(row, book)))
}

function messages(db, pk, sinceApple, sinceId = 0) {
  return db.prepare(`
    SELECT m.Z_PK, m.ZMESSAGEDATE, m.ZISFROMME, m.ZFROMJID, m.ZGROUPMEMBER, m.ZTEXT, m.ZMESSAGETYPE,
           m.ZPARENTMESSAGE, mi.ZTITLE AS caption, mi.ZMEDIALOCALPATH AS localPath, mi.ZMOVIEDURATION AS seconds,
           p.ZISFROMME AS parentFromMe
    FROM ZWAMESSAGE m LEFT JOIN ZWAMEDIAITEM mi ON mi.Z_PK = m.ZMEDIAITEM
    LEFT JOIN ZWAMESSAGE p ON p.Z_PK = m.ZPARENTMESSAGE
    WHERE m.ZCHATSESSION = ? AND m.ZMESSAGEDATE > ? AND m.Z_PK > ?
    ORDER BY m.ZMESSAGEDATE, m.Z_PK`).all(pk, sinceApple, sinceId)
}

const recordOf = (r, name, book) => {
  const d = when(r.ZMESSAGEDATE)
  const type = TYPES[r.ZMESSAGETYPE] || `type${r.ZMESSAGETYPE}`
  const mention = book.resolveMentions(r.ZTEXT || "")
  return {
    rec: { id: r.Z_PK, at: d.toISOString(), from: name(r), type, text: mention.text, caption: r.caption || "", media: r.localPath || "", seconds: r.seconds || 0, replyTo: r.ZPARENTMESSAGE || null },
    d, type, mentions: mention.logins,
  }
}

// Importable reader. since: Date | ISO string | ms; sinceId: only ids above it. No side effects on disk
// beyond the snapshot copy (when the helper's copy is not usable).
export function loadMessages({ sinceId = 0, since, stateDir = STATE_DEFAULT } = {}) {
  const P = paths(stateDir)
  const pk = Number(readJson(P.CONFIG, {}).pk)
  if (!pk) return []
  const db = snapshot(stateDir)
  const book = nameBook(db, pk, P)
  const name = senderNamer(db, pk, P, book)
  const sinceApple = since == null ? 0 : new Date(since).getTime() / 1000 - APPLE_EPOCH
  return messages(db, pk, sinceApple, Number(sinceId) || 0).map((r) => {
    const { rec, type, mentions } = recordOf(r, name, book)
    const login = r.ZISFROMME ? book.myLogin : book.loginOf(senderJid(r, book))
    return {
      id: rec.id, at: rec.at, from: rec.from, login, isMe: !!r.ZISFROMME, type, text: rec.text, caption: rec.caption,
      media: rec.media, seconds: rec.seconds, replyTo: rec.replyTo, replyToIsMe: r.ZPARENTMESSAGE ? !!r.parentFromMe : false, mentions,
    }
  })
}

function main() {
const STATE = STATE_DEFAULT
const P = paths(STATE)
const { CONFIG, CURSOR } = P
const cmd = process.argv[2]

if (cmd === "find") {
  const q = process.argv[3] || ""
  const db = snapshot(STATE, { own: true })
  const rows = db.prepare(`SELECT s.Z_PK AS pk, s.ZPARTNERNAME AS name,
      (SELECT count(*) FROM ZWAGROUPMEMBER g WHERE g.ZCHATSESSION = s.Z_PK) AS members,
      s.ZLASTMESSAGEDATE AS last
    FROM ZWACHATSESSION s WHERE s.ZSESSIONTYPE = 1 AND s.ZPARTNERNAME LIKE ? ORDER BY s.ZLASTMESSAGEDATE DESC`).all(`%${q}%`)
  for (const r of rows) console.log(`${r.pk}\t${r.name}\t${r.members} members\tlast ${r.last ? fmt(when(r.last)) : "—"}`)
  if (!rows.length) console.log("no group matches")
} else if (cmd === "use") {
  const pk = Number(process.argv[3])
  const db = snapshot(STATE, { own: true })
  const s = db.prepare("SELECT Z_PK AS pk, ZPARTNERNAME AS name, ZCONTACTJID AS jid FROM ZWACHATSESSION WHERE Z_PK = ? AND ZSESSIONTYPE = 1").get(pk)
  if (!s) { console.error(`no group with id ${pk}`); process.exit(2) }
  mkdirSync(STATE, { recursive: true })
  writeFileSync(CONFIG, JSON.stringify({ pk: s.pk, name: s.name, jid: s.jid, setAt: new Date().toISOString() }, null, 2))
  console.log(`team group = ${s.name} (${s.pk}); state in ${STATE}`)
} else if (cmd === "members") {
  const pk = chatPk(P); const db = snapshot(STATE); const book = nameBook(db, pk, P)
  for (const m of book.members.values())
    console.log(`${book.byJid(m.ZMEMBERJID)}\t${mask(m.ZMEMBERJID)}${m.ZISADMIN ? "\tadmin" : ""}${m.ZISACTIVE === 0 ? "\tleft" : ""}`)
} else if (cmd === "status" || cmd === "read") {
  const pk = chatPk(P); const db = snapshot(STATE)
  const cursor = readJson(CURSOR, {})
  const since = arg("--since") ? (new Date(`${arg("--since")}T00:00:00+02:00`).getTime() / 1000 - APPLE_EPOCH) : has("--all") ? 0 : (cursor[pk] ?? 0)
  const rows = messages(db, pk, since)
  if (cmd === "status") {
    const last = rows.at(-1)
    console.log(`${rows.length} new in ${readJson(CONFIG, {}).name || pk}${last ? ` · latest ${fmt(when(last.ZMESSAGEDATE))}` : ""}`)
    process.exit(0)
  }
  const book = nameBook(db, pk, P)
  const name = senderNamer(db, pk, P, book)
  const byPk = new Map(rows.map((r) => [r.Z_PK, r]))
  mkdirSync(join(STATE, "inbox"), { recursive: true })
  const lines = []
  for (const r of rows) {
    const { rec, d, type } = recordOf(r, name, book)
    const parent = r.ZPARENTMESSAGE && byPk.get(r.ZPARENTMESSAGE)
    appendFileSync(join(STATE, "inbox", `${day(d)}.jsonl`), JSON.stringify(rec) + "\n")
    const body = type === "text" || type === "link" ? rec.text : `[${type}${rec.seconds ? ` ${Math.round(rec.seconds)}s` : ""}${rec.caption ? `: ${rec.caption}` : ""}${rec.text ? ` ${rec.text}` : ""}${rec.media ? "" : " · not downloaded"}]`
    lines.push(`${fmt(d)} | ${rec.from}${parent ? ` ↩ ${name(parent)}` : ""} | ${body.replace(/\s+/g, " ").trim()}`)
  }
  if (lines.length) appendFileSync(join(STATE, "transcript.md"), lines.join("\n") + "\n")
  console.log(lines.join("\n") || "nothing new")
  if (!has("--no-advance") && rows.length) {
    cursor[pk] = rows.at(-1).ZMESSAGEDATE
    writeFileSync(CURSOR, JSON.stringify(cursor, null, 2))
  }
} else {
  console.log(readFileSync(new URL(import.meta.url), "utf8").split("\n").slice(1, 15).join("\n"))
}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
