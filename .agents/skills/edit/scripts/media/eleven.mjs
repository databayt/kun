// eleven — ElevenLabs for the narration line (voice.mjs): listen to library voices, record the one a person picked, read lines.
//
// Paid by the character, so a line is asked for once and kept in the TTS cache under (model, voice, language, text, try).
// The pick is a file, <VOICE_DIR>/_brands/<brand>.json: which voice reads for a brand, who chose it and when. Without it there
// is no narration: no default voice stands in for a brand's own.
// Endpoints: elevenlabs.io/docs/api-reference (shared-voices, voices/add, text-to-speech), read 2026-12-30.
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { isAbsolute, join, relative, resolve, sep } from "node:path"
import { KUN_DIR, MEDIA_HOME, VOICE_DIR } from "./rt.mjs"

const API = "https://api.elevenlabs.io/v1"
export const ELEVEN_MODEL = process.env.MEDIA_ELEVEN_TTS || "eleven_v4"
const pickFile = (brand, dir = VOICE_DIR) => join(dir, "_brands", `${brand}.json`)

/** The key from the environment, kun's .env or the Keychain (`video-tools.mjs setup elevenlabs` puts it there). */
export function elevenKey(env = process.env) {
  if (env.ELEVENLABS_API_KEY) return env.ELEVENLABS_API_KEY.trim()
  const file = join(KUN_DIR, ".env")
  const line = existsSync(file) ? /^ELEVENLABS_API_KEY=(.+)$/m.exec(readFileSync(file, "utf8"))?.[1] : null
  const key = line?.replace(/^["']|["']$/g, "").trim() || spawnSync("security", ["find-generic-password", "-s", "databayt", "-a", "ELEVENLABS_API_KEY", "-w"], { encoding: "utf8" }).stdout?.trim()
  if (!key) throw new Error("ELEVENLABS_API_KEY is missing: node ~/kun/.claude/scripts/video-tools.mjs setup elevenlabs")
  return key
}

/** Whose narration `out` is: the brand of the film it sits in, or of ~/media/<repo>/. Null anywhere else. */
export function brandOf(out, home = MEDIA_HOME) {
  const [first, film] = relative(home, resolve(out)).split(sep)
  if (!first || first === ".." || isAbsolute(first)) return null
  if (first !== "_projects") return first.startsWith("_") ? null : first
  const file = join(home, first, film ?? "", "project.json")
  return film && existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")).brand ?? null) : null
}

async function call(path, { key, send = fetch, ...init }) {
  const r = await send(`${API}${path}`, { ...init, headers: { "xi-api-key": key, ...init.headers }, signal: AbortSignal.timeout(120_000) })
  if (r.ok) return r
  const d = (await r.json().catch(() => null))?.detail
  throw Object.assign(new Error(`elevenlabs ${r.status}: ${String(d?.message ?? d ?? "no reason given").slice(0, 200)}`), { status: r.status })
}

/** Library voices of one language with the sample each one publishes. Listening costs nothing. */
export async function library({ key, out, lang = "ar", gender, count = 8, send = fetch }) {
  const q = new URLSearchParams({ language: lang, page_size: String(count), ...(gender ? { gender } : {}) })
  const { voices = [] } = await (await call(`/shared-voices?${q}`, { key, send })).json()
  mkdirSync(out, { recursive: true })
  const rows = []
  for (const [i, v] of voices.entries()) {
    const row = { id: v.voice_id, owner: v.public_owner_id, name: v.name, gender: v.gender, age: v.age, accent: v.accent, use: v.use_case, noticeDays: v.notice_period ?? null, rate: v.rate ?? null }
    const sample = v.preview_url ? await send(v.preview_url).catch(() => null) : null
    if (sample?.ok) {
      row.file = join(out, `${String(i + 1).padStart(2, "0")}-${v.voice_id}.mp3`)
      writeFileSync(row.file, Buffer.from(await sample.arrayBuffer()))
    }
    rows.push(row)
  }
  writeFileSync(join(out, "voices.json"), `${JSON.stringify(rows, null, 2)}\n`)
  return rows
}

/** Record the voice a person chose, and add it to the account so it can read. `by` has no default: an agent never picks. */
export async function pick(brand, { key, id, owner, name, by, date, send = fetch, dir = VOICE_DIR }) {
  if (!/^[a-z]+$/.test(brand || "") || !id || !owner || !name || !by) throw new Error('usage: voice pick <brand> --id <voice id> --owner <public owner id> --name "<name>" --by <login>')
  const added = await (await call(`/voices/add/${encodeURIComponent(owner)}/${encodeURIComponent(id)}`, { key, send, method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ new_name: `${brand}: ${name}` }) })).json()
  const rec = { engine: "elevenlabs", voiceId: added.voice_id || id, libraryId: id, owner, name, model: ELEVEN_MODEL, by, date }
  mkdirSync(join(dir, "_brands"), { recursive: true, mode: 0o700 })
  writeFileSync(pickFile(brand, dir), `${JSON.stringify(rec, null, 2)}\n`)
  return rec
}

export const picked = (brand, dir = VOICE_DIR) => (brand && /^[a-z]+$/.test(brand) && existsSync(pickFile(brand, dir)) ? JSON.parse(readFileSync(pickFile(brand, dir), "utf8")) : null)

/** One file per line, in order, and how many characters were bought. A line already in the cache is not bought again. */
export async function elevenLines(texts, { key, voice, lang, attempt = 1, cache, send = fetch }) {
  mkdirSync(cache, { recursive: true })
  const files = []
  let characters = 0
  for (const text of texts) {
    const name = createHash("sha256").update(JSON.stringify(["elevenlabs", voice.model, voice.voiceId, lang, text, attempt])).digest("hex").slice(0, 16)
    const file = join(cache, `${name}.mp3`)
    if (!existsSync(file)) {
      const r = await call(`/text-to-speech/${encodeURIComponent(voice.voiceId)}?output_format=mp3_44100_128`, { key, send, method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, model_id: voice.model, language_code: lang }) })
      writeFileSync(`${file}.part`, Buffer.from(await r.arrayBuffer()))
      renameSync(`${file}.part`, file)
      characters += text.length
    }
    files.push(file)
  }
  return { files, characters }
}
