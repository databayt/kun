// node --test .claude/skills/edit/scripts/media/eleven.test.mjs
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { elevenLines, library, pick, picked } from "./eleven.mjs"

const tmp = () => mkdtempSync(join(tmpdir(), "eleven-"))
const VOICE = { voiceId: "mine", model: "eleven_v4" }
function fake(...answers) {
  const calls = []
  return { calls, send: async (url, init) => (calls.push({ url: String(url), init }), answers[Math.min(calls.length, answers.length) - 1]()) }
}

test("a line is bought once", async () => {
  const cache = tmp(), f = fake(() => new Response("mp3"))
  const ask = { key: "k", voice: VOICE, lang: "ar", cache, send: f.send }
  const one = await elevenLines(["مرحبا", "أهلا"], ask)
  assert.equal(one.characters, 9)
  assert.equal(readFileSync(one.files[0], "utf8"), "mp3")
  assert.deepEqual(await elevenLines(["مرحبا", "أهلا"], ask), { files: one.files, characters: 0 })
  assert.equal(f.calls.length, 2)
  assert.match(f.calls[0].url, /\/v1\/text-to-speech\/mine\?output_format=mp3_44100_128$/)
  assert.deepEqual(JSON.parse(f.calls[0].init.body), { text: "مرحبا", model_id: "eleven_v4", language_code: "ar" })
  // another try is a new reading
  assert.equal((await elevenLines(["مرحبا"], { ...ask, attempt: 2 })).characters, 5)
})

test("a refusal stops the run and keeps nothing", async () => {
  const f = fake(() => Response.json({ detail: { message: "quota exceeded" } }, { status: 401 }))
  await assert.rejects(elevenLines(["مرحبا"], { key: "k", voice: VOICE, lang: "ar", cache: tmp(), send: f.send }), /401: quota exceeded/)
})

test("the pick needs a person, and is read back for that brand only", async () => {
  const dir = tmp(), f = fake(() => Response.json({ voice_id: "added" }))
  await assert.rejects(pick("sajiyah", { key: "k", id: "v", owner: "o", name: "Hana", dir, send: f.send }), /--by <login>/)
  assert.equal(f.calls.length, 0)
  await pick("sajiyah", { key: "k", id: "v", owner: "o", name: "Hana", by: "abdout", date: "2026-12-30", dir, send: f.send })
  assert.match(f.calls[0].url, /\/voices\/add\/o\/v$/)
  assert.deepEqual([picked("sajiyah", dir).voiceId, picked("sajiyah", dir).by, picked("mkan", dir), picked("../x", dir)], ["added", "abdout", null, null])
})

test("the library keeps each voice's own sample", async () => {
  const out = tmp(), f = fake(() => Response.json({ voices: [{ voice_id: "v1", public_owner_id: "o1", name: "Hana", preview_url: "https://x.test/1.mp3" }, { voice_id: "v2", name: "No sample" }] }), () => new Response("sample"))
  const rows = await library({ key: "k", out, gender: "female", send: f.send })
  assert.match(f.calls[0].url, /language=ar&page_size=8&gender=female$/)
  assert.equal(readFileSync(rows[0].file, "utf8"), "sample")
  assert.equal(rows[1].file, undefined)
  assert.equal(f.calls[1].init, undefined, "the key is not sent to the sample's host")
})

test("sajiyah is never read by a stand-in", () => {
  const dir = tmp(), script = join(dir, "s.json")
  writeFileSync(script, JSON.stringify({ lines: ["مرحبا"] }))
  const gen = (...more) => spawnSync(process.execPath, [new URL("./voice.mjs", import.meta.url).pathname, "gen", script, "--out", join(dir, "o"), "--brand", "sajiyah", ...more], { encoding: "utf8", env: { ...process.env, MEDIA_VOICE_DIR: dir, ELEVENLABS_API_KEY: "" } })
  assert.match(gen().stderr, /only by its picked ElevenLabs voice/)
  assert.match(gen("--engine", "gemini").stderr, /only by its picked ElevenLabs voice/)
  // the film's own folder says it too, with no --brand at all
  const film = join(dir, "media", "_projects", "f1")
  mkdirSync(film, { recursive: true })
  writeFileSync(join(film, "project.json"), JSON.stringify({ brand: "sajiyah" }))
  const quiet = spawnSync(process.execPath, [new URL("./voice.mjs", import.meta.url).pathname, "gen", script, "--out", join(film, "07-audio"), "--engine", "gemini"], { encoding: "utf8", env: { ...process.env, MEDIA_HOME: join(dir, "media"), MEDIA_VOICE_DIR: dir } })
  assert.match(quiet.stderr, /only by its picked ElevenLabs voice/)
  assert.match(gen("--engine", "elevenlabs").stderr, /nobody has picked an ElevenLabs voice for sajiyah/)
})
