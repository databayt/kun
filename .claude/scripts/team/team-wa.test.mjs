// Tests for team-wa.mjs loadMessages — invented ids and text only, a throwaway state dir.
import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { loadMessages } from "../team-wa.mjs"

const APPLE = 978_307_200
const at = (iso) => new Date(iso).getTime() / 1000 - APPLE

function fixture(people, fresh = true) {
  const dir = mkdtempSync(join(tmpdir(), "team-wa-"))
  mkdirSync(join(dir, "snap"))
  const db = new DatabaseSync(join(dir, "snap", "ChatStorage.sqlite"))
  db.exec(`
    CREATE TABLE ZWACHATSESSION (Z_PK INTEGER PRIMARY KEY, ZSESSIONTYPE INT, ZCONTACTJID TEXT, ZPARTNERNAME TEXT);
    CREATE TABLE ZWAGROUPMEMBER (Z_PK INTEGER PRIMARY KEY, ZCHATSESSION INT, ZMEMBERJID TEXT, ZFIRSTNAME TEXT, ZISADMIN INT, ZISACTIVE INT);
    CREATE TABLE ZWAPROFILEPUSHNAME (Z_PK INTEGER PRIMARY KEY, ZJID TEXT, ZPUSHNAME TEXT);
    CREATE TABLE ZWAMEDIAITEM (Z_PK INTEGER PRIMARY KEY, ZTITLE TEXT, ZMEDIALOCALPATH TEXT, ZMOVIEDURATION REAL);
    CREATE TABLE ZWAMESSAGE (Z_PK INTEGER PRIMARY KEY, ZCHATSESSION INT, ZMESSAGEDATE REAL, ZISFROMME INT, ZFROMJID TEXT, ZGROUPMEMBER INT,
      ZTEXT TEXT, ZMESSAGETYPE INT, ZPARENTMESSAGE INT, ZMEDIAITEM INT);
    INSERT INTO ZWACHATSESSION VALUES (1, 1, '111@g.us', 'Test group'), (2, 0, '901001@lid', 'Sami'), (3, 0, '902002@lid', 'You');
    INSERT INTO ZWAGROUPMEMBER VALUES (1, 1, '901001@lid', 'Sami', 0, 1), (2, 1, '902002@lid', NULL, 1, 1), (3, 1, '903003@lid', NULL, 0, 1);
    INSERT INTO ZWAPROFILEPUSHNAME VALUES (1, '903003@lid', 'Pushy');
    INSERT INTO ZWAMEDIAITEM VALUES (1, 'a caption', 'Media/x/a.jpg', 0);
  `)
  const ins = db.prepare("INSERT INTO ZWAMESSAGE VALUES (?,?,?,?,?,?,?,?,?,?)")
  ins.run(10, 1, at("2026-01-01T10:00:00Z"), 0, "901001@lid", 1, "hello team", 0, null, null)
  ins.run(11, 1, at("2026-01-01T10:05:00Z"), 1, null, null, "ping @903003 and @901001 and @999999", 0, 10, null)
  ins.run(12, 1, at("2026-01-01T10:06:00Z"), 0, "903003@lid", 3, "photo", 1, 11, 1)
  ins.run(13, 2, at("2026-01-01T10:07:00Z"), 0, "901001@lid", null, "another chat", 0, null, null)
  db.close()
  writeFileSync(join(dir, "config.json"), JSON.stringify({ pk: 1, name: "Test group", jid: "111@g.us" }))
  if (people) writeFileSync(join(dir, "people.json"), JSON.stringify(people))
  writeFileSync(join(dir, "snap", "health.json"), JSON.stringify({ ok: true, reason: null, at: new Date(fresh ? Date.now() : 0).toISOString(), copied: 0 }))
  return dir
}

test("importing the module has no side effects and exports loadMessages", () => {
  assert.equal(typeof loadMessages, "function")
})

test("loadMessages returns the group's messages with the documented shape", () => {
  const dir = fixture({ me: "Owner", "901001@lid": "Sami Name", logins: { "901001@lid": "sami", "903003@lid": "pushy" } })
  const rows = loadMessages({ stateDir: dir })
  assert.deepEqual(rows.map((r) => r.id), [10, 11, 12], "other chats are not returned")
  assert.deepEqual(Object.keys(rows[0]).sort(), ["at", "caption", "from", "id", "isMe", "login", "media", "mentions", "replyTo", "replyToIsMe", "seconds", "text", "type"])
  assert.equal(rows[0].from, "Sami Name")
  assert.equal(rows[0].login, "sami")
  assert.equal(rows[0].isMe, false)
  assert.equal(rows[1].isMe, true)
  assert.equal(rows[1].from, "Owner")
  assert.equal(rows[1].login, "owner")
  assert.equal(rows[1].replyTo, 10)
  assert.equal(rows[1].replyToIsMe, false)
  assert.equal(rows[2].replyToIsMe, true)
  assert.equal(rows[2].type, "image")
  assert.equal(rows[2].caption, "a caption")
  assert.equal(rows[2].media, "Media/x/a.jpg")
  assert.equal(rows[2].login, "pushy")
  assert.equal(rows[2].from, "Pushy")
})

test("@digits mentions resolve to display names and logins; unknown numbers stay", () => {
  const dir = fixture({ logins: { "901001@lid": "sami", "903003@lid": "pushy" } })
  const m = loadMessages({ stateDir: dir })[1]
  assert.equal(m.text, "ping @Pushy and @Sami and @999999")
  assert.deepEqual(m.mentions, ["pushy", "sami"])
})

test("the old people.json shape (names only) still works", () => {
  const dir = fixture({ "901001@lid": "Old Name" })
  const rows = loadMessages({ stateDir: dir })
  assert.equal(rows[0].from, "Old Name")
  assert.equal(rows[0].login, null)
  assert.equal(rows[1].from, "Abdout")
  assert.equal(rows[1].login, "abdout")
})

test("sinceId and since filter", () => {
  const dir = fixture({})
  assert.deepEqual(loadMessages({ stateDir: dir, sinceId: 10 }).map((r) => r.id), [11, 12])
  assert.deepEqual(loadMessages({ stateDir: dir, since: "2026-01-01T10:05:30Z" }).map((r) => r.id), [12])
})

test("no team group configured → empty list", () => {
  const dir = mkdtempSync(join(tmpdir(), "team-wa-"))
  assert.deepEqual(loadMessages({ stateDir: dir }), [])
})
