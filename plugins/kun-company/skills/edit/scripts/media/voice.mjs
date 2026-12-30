#!/usr/bin/env node
// voice — local Arabic narration with a consented house voice (Chatterbox Multilingual v3 on MLX).
//
//   voice status [id]                                   consent + sample state of every voice
//   voice record <id> --speaker "<name>" [--seconds 15]  record the reference sample at this Mac's mic
//   voice consent <id> --given | --revoke                record the speaker's yes (or withdraw it)
//   voice gen <script.json> --out <dir> [--retries 3] [--take <wav>]  synthesize + gate every line → <dir>/voice.json
//                                                       (--take: re-split a kept batch take, no new request)
//                                                       script.engine "gemini" = a stock Google voice
//                                                       (script.voice e.g. "Charon", script.style) —
//                                                       no clone, so no consent; GEMINI_API_KEY from kun/.env;
//                                                       --model picks the TTS model (default gemini-3.8-flash-tts)
//                                                       --dialect <saudi|egyptian|sudanese|msa|neutral> and --style "<free text>" (or the script's
//                                                       `dialect`/`style` fields) steer a Gemini delivery: the dialect directive is prepended
//                                                       to the speech_metadata style (never the spoken text). Arabic lines only. Chatterbox
//                                                       cannot do dialect: gen warns once and records dialectApplied:false in voice.json;
//                                                       a dialect other than msa/neutral auto-selects Gemini unless --engine chatterbox
//                                                       is forced (--engine gemini|chatterbox, else script.engine). Stock voices only —
//                                                       the consent gate is untouched.
//   voice library --out <dir> [--lang ar] [--gender female] [--count 8]
//                                                       ElevenLabs library voices to listen to: their own samples, free
//   voice pick <brand> --id <voice id> --owner <public owner id> --name "<name>" --by <login>
//                                                       the voice a person chose by ear; gen --brand <brand> reads with it
//   voice gen <script.json> --out <dir> --brand sajiyah  ElevenLabs, with the picked voice only (ELEVENLABS_API_KEY, paid by
//                                                       the character; a line already made is never bought again)
//   voice mix <voice.json> --cues <cues.json> --duration S --out <file.wav> [--lufs -16] [--lead 0.25]
//   voice revoke <id>                                   withdraw consent + list published assets using it
//
// Samples and consent live in ~/Library/Application Support/databayt/voice/<id>/ (mode 700): never in
// git, never in ~/media (that syncs to Drive). No valid consent → gen returns captionsOnly and the
// video ships with captions alone. A line whose transcript drifts from the script (CER > budget) or
// whose length is implausible is retried, then dropped — its caption still carries the meaning.
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { basename, join, resolve } from "node:path"
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { brandOf, elevenKey, elevenLines, library, pick, picked } from "./eleven.mjs"
import { arg, budgets, cer, FFMPEG, flag, KUN_DIR, normAr, positional, probe, sh, VOICE_DIR } from "./rt.mjs"

const MODEL = process.env.MEDIA_TTS_MODEL || "mlx-community/chatterbox-multilingual-v3"
const WHISPER = "mlx-community/whisper-large-v3-turbo"
const PY = join(homedir(), ".local/share/uv/tools/mlx-audio/bin/python")
const WPY = join(homedir(), ".local/share/uv/tools/mlx-whisper/bin/python")
const here = new URL(".", import.meta.url).pathname
const [sub, ...rest] = positional()
const today = new Date().toISOString().slice(0, 10)

// Gemini TTS — a stock voice through the Interactions API (gemini-3.8-*-tts). The text field is a
// verbatim transcript; delivery goes in a speech_metadata style annotation, never in the text (older
// prompt-style directions get read aloud). The free tier allows ~10 requests a day per model, so a
// whole script goes in ONE request with long pauses between lines, split back at the widest gaps —
// and every line is cached by (model, voice, style, text) so a re-render spends nothing.
const TTS_CACHE = join(process.env.MEDIA_CACHE || join(homedir(), ".cache/media"), "tts")
function geminiKey() {
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY.trim()
  const m = /^GEMINI_API_KEY=(.*)$/m.exec(readFileSync(join(KUN_DIR, ".env"), "utf8"))
  if (!m) throw new Error("GEMINI_API_KEY missing from kun/.env")
  return m[1].replace(/^["']|["']$/g, "").trim()
}
const ttsKey = (o, text) => createHash("sha256").update(JSON.stringify([o.model, o.voice, o.style, text, o.attempt])).digest("hex").slice(0, 16)
async function geminiSay(text, { model, voice, style }) {
  const body = { model, input: [{ type: "user_input", content: [{ type: "text", text, annotations: style ? [{ type: "speech_metadata", style }] : [] }] }], response_format: { type: "audio" }, generation_config: { speech_config: [{ voice }] } }
  for (let k = 0; k < 4; k++) {
    const r = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", { method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": geminiKey() }, body: JSON.stringify(body) })
    const j = await r.json().catch(() => ({}))
    if (r.status === 429 && /per day/i.test(j.error?.message || "")) throw new Error(`gemini ${model}: daily free quota used — ${j.error.message.replace(/ or upgrade.*$/, "")}`)
    if (r.status === 429 || r.status >= 500) { await new Promise((ok) => setTimeout(ok, 15000 * (k + 1))); continue }
    if (!r.ok) throw new Error(`gemini ${r.status}: ${(j.error?.message || "").slice(0, 200)}`)
    const data = j.steps?.flatMap((s) => s.content || []).find((c) => c.data)?.data
    if (!data) throw new Error("gemini returned no audio")
    return Buffer.from(data, "base64")
  }
  throw new Error(`gemini ${model}: rate-limited after 4 tries`)
}
const toWav = (buf, file) => {
  const tmp = file + ".raw"
  writeFileSync(tmp, buf)
  const isWav = buf.subarray(0, 4).toString() === "RIFF"   // WAV by default; bare 24 kHz PCM on some tiers
  ffmpeg([...(isWav ? [] : ["-f", "s16le", "-ar", "24000", "-ac", "1"]), "-i", tmp, "-c:a", "pcm_s16le", file])
  spawnSync("rm", ["-f", tmp])
}
// Where a batched take breaks into its lines. The voice does not always honour the long pauses:
// breaks came out 0.40–0.64 s, and a sentence pause inside a line (after «بِالقَلَم.») was wider
// than one real break — so width alone cannot tell them apart. Every pause ≥ 0.3 s (at -30 dB) is a
// candidate; each break snaps to the candidate nearest where it should fall, by the share of the
// characters spoken before it. Whisper's CER gate then checks every piece against its own line.
function splitTake(all, texts) {
  const n = texts.length
  const total = probe(all).duration
  const log = spawnSync(FFMPEG, ["-hide_banner", "-nostats", "-i", all, "-af", "silencedetect=n=-30dB:d=0.3", "-f", "null", "-"], { encoding: "utf8" }).stderr
  const gaps = [...log.matchAll(/silence_end: ([\d.]+) \| silence_duration: ([\d.]+)/g)].map((m) => ({ mid: +m[1] - +m[2] / 2, d: +m[2] })).filter((g) => g.mid > 0.2 && g.mid < total - 0.2)
  if (gaps.length < n - 1) return null
  const chars = texts.map((t) => t.replace(/[\u064B-\u0652\s]/g, "").length)
  const sum = chars.reduce((a, b) => a + b, 0)
  const cuts = []
  let acc = 0
  let from = 0
  for (let k = 0; k < n - 1; k++) {
    acc += chars[k]
    const want = (total * acc) / sum
    // the nearest remaining candidate, leaving enough candidates for the breaks still to come
    let best = -1
    for (let j = from; j <= gaps.length - (n - 1 - k); j++) if (best < 0 || Math.abs(gaps[j].mid - want) < Math.abs(gaps[best].mid - want)) best = j
    if (best < 0) return null
    cuts.push(gaps[best].mid)
    from = best + 1
  }
  return cuts
}

// Whisper writes a spoken number as digits («37») where the script spells it («سبعةً وثلاثينَ»), and
// the CER gate failed a correct line on that alone (then spent two retries). Numbers are set aside on
// both sides — digit runs in what was heard, number words on either side — before the comparison.
const NUM_WORDS = /^(?:و|ب|ل|وب|ول)?(?:صفر|واحد|واحدة|اثنان|اثنين|اثنتان|ثلاث|ثلاثة|أربع|أربعة|خمس|خمسة|ست|ستة|سبع|سبعة|ثمان|ثماني|ثمانية|تسع|تسعة|عشر|عشرة|عشرون|عشرين|ثلاثون|ثلاثين|أربعون|أربعين|خمسون|خمسين|ستون|ستين|سبعون|سبعين|ثمانون|ثمانين|تسعون|تسعين|مئة|مائة|مئتان|مئتين|ألف|آلاف|ألفان|ألفين|بالمئة|بالمائة)$/
function numbersAside(text, heard) {
  const plainWord = (w) => w.replace(/[\u064B-\u0652\u0640،,.!؟?:;]/g, "")
  const words = (x) => x.split(/\s+/).filter((w) => w && !NUM_WORDS.test(plainWord(w))).join(" ")
  const h = heard.replace(/[0-9٠-٩]+(?:[.,٫][0-9٠-٩]+)?\s*[%٪]?/g, " ")
  return [words(text), words(h)]
}

async function geminiLines(texts, o) {
  mkdirSync(TTS_CACHE, { recursive: true })
  const files = texts.map((t) => join(TTS_CACHE, `${ttsKey(o, t)}.wav`))
  const todo = texts.map((t, i) => i).filter((i) => !existsSync(files[i]))
  if (todo.length > 1) {
    // one request: lines separated by a double long pause, cut back at the N-1 widest silences
    const all = o.take || join(TTS_CACHE, `batch-${process.pid}.wav`)
    if (!o.take) toWav(await geminiSay(todo.map((i) => texts[i]).join(" <long pause> <long pause> <long pause> "), o), all)
    const cuts = splitTake(all, todo.map((i) => texts[i]))
    if (cuts) {
      const edges = [0, ...cuts, probe(all).duration]
      todo.forEach((i, k) => ffmpeg(["-i", all, "-ss", edges[k].toFixed(3), "-to", edges[k + 1].toFixed(3), "-c:a", "pcm_s16le", files[i]]))
      if (!o.take) spawnSync("rm", ["-f", all])
    } else {
      // never fall back to a request per line: at ~10 free requests a day that one fallback spends the
      // whole day. Keep the take for a look and fail; `voice gen … --take <wav>` re-splits it for free.
      throw new Error(`gemini: batch split found no clean line breaks — take kept at ${all}; re-split with --take ${all}, or re-punctuate a line`)
    }
  }
  if (todo.length === 1) toWav(await geminiSay(texts[todo[0]], o), files[todo[0]])
  return files
}

function consent(id) {
  const dir = join(VOICE_DIR, id)
  const f = join(dir, "consent.md")
  if (!existsSync(f)) return { id, dir, ok: false, reason: "no consent.md" }
  const fm = Object.fromEntries((/^---\n([\s\S]*?)\n---/.exec(readFileSync(f, "utf8"))?.[1] || "").split("\n").map((l) => l.split(/:\s*/, 2).map((x) => x?.trim())).filter((kv) => kv[0]))
  const ok = fm.consent === "given" && fm.revoked !== "true" && (fm.review_by || "0") >= today && existsSync(join(dir, "reference.wav"))
  const reason = ok ? "valid" : fm.revoked === "true" ? "revoked" : fm.consent !== "given" ? `consent: ${fm.consent || "missing"}` : (fm.review_by || "0") < today ? `expired ${fm.review_by}` : "no reference.wav"
  return { id, dir, ok, reason, speaker: fm.speaker, review_by: fm.review_by }
}

function writeConsent(id, patch) {
  const dir = join(VOICE_DIR, id)
  const f = join(dir, "consent.md")
  const cur = existsSync(f) ? readFileSync(f, "utf8") : ""
  const fm = Object.fromEntries((/^---\n([\s\S]*?)\n---/.exec(cur)?.[1] || "").split("\n").map((l) => l.split(/:\s*/, 2)).filter((kv) => kv[0]))
  const next = {
    voice: id, speaker: "", consent: "pending", date: today,
    scope: "Arabic narration for databayt product tutorials, support clips and marketing videos across all brands; synthesized by AI from this sample and labelled as an AI voice where shown",
    review_by: new Date(Date.now() + 365 * 864e5).toISOString().slice(0, 10), revoked: "false",
    ...fm, ...patch,
  }
  const body = `---\n${Object.entries(next).map(([k, v]) => `${k}: ${v}`).join("\n")}\n---\n\n` +
    `Consent for the "${id}" house voice.\n\n` +
    `- The speaker agrees that an AI voice cloned from this sample (zero-shot; no model is trained on it) narrates databayt videos within the scope above.\n` +
    `- To withdraw: tell Abdout, or run \`media.sh voice revoke ${id}\`. Every published asset using this voice is then re-rendered captions-only.\n` +
    `- A signed copy (consent-signed.pdf) in this folder is recommended.\n`
  mkdirSync(dir, { recursive: true })
  chmodSync(VOICE_DIR, 0o700)
  chmodSync(dir, 0o700)
  writeFileSync(f, body)
  return consent(id)
}

function ffmpeg(args) {
  const r = spawnSync(FFMPEG, ["-hide_banner", "-loglevel", "error", "-y", ...args], { encoding: "utf8" })
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr.slice(-600)}`)
}

// --- status ---------------------------------------------------------------------------------
if (sub === "status") {
  const ids = rest[0] ? [rest[0]] : existsSync(VOICE_DIR) ? readdirSync(VOICE_DIR).filter((d) => !d.startsWith(".")) : []
  if (!ids.length) console.log("voice   none recorded — captions-only until `media.sh voice record house-ar --speaker \"<name>\"`")
  for (const id of ids) {
    const c = consent(id)
    console.log(`voice   ${id}: ${c.ok ? "ready" : "NOT usable"} (${c.reason}${c.speaker ? `, speaker ${c.speaker}` : ""}${c.review_by ? `, review by ${c.review_by}` : ""})`)
  }
  process.exit(0)
}

// --- record ---------------------------------------------------------------------------------
if (sub === "record") {
  const id = rest[0]
  const speaker = arg("speaker")
  if (!id || !speaker) throw new Error('usage: voice record <id> --speaker "<name>" [--seconds 15]')
  const secs = Number(arg("seconds", "15"))
  const dir = join(VOICE_DIR, id)
  mkdirSync(dir, { recursive: true })
  const prompt = "مرحباً بكم. في هذا الدرس سنتعلم خطوة بخطوة كيف ننجز المهمة بسهولة، ثم نراجع النتيجة معاً قبل الحفظ."
  writeFileSync(join(dir, "reference.txt"), prompt + "\n")
  console.log(`Read this aloud, calmly, starting when recording begins (${secs}s):\n\n  ${prompt}\n`)
  const raw = join(dir, "reference.raw.wav")
  ffmpeg(["-f", "avfoundation", "-i", ":0", "-t", String(secs), "-ar", "48000", "-ac", "1", raw])
  // trim the lead-in / tail silence, gentle denoise, level to −20 LUFS for a stable clone
  ffmpeg(["-i", raw, "-af", "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.1,areverse,silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.2,areverse,afftdn=nf=-25,loudnorm=I=-20:TP=-2:LRA=7", "-ar", "24000", "-ac", "1", join(dir, "reference.wav")])
  const c = writeConsent(id, { speaker, consent: "pending", date: today })
  console.log(JSON.stringify({ recorded: join(dir, "reference.wav"), seconds: probe(join(dir, "reference.wav")).duration, consent: c }, null, 2))
  console.log(`\nNext: once ${speaker} agrees to the scope in consent.md → media.sh voice consent ${id} --given`)
  process.exit(0)
}

// --- consent / revoke -----------------------------------------------------------------------
if (sub === "consent" || sub === "revoke") {
  const id = rest[0]
  if (!id) throw new Error(`usage: voice ${sub} <id>`)
  if (sub === "consent" && flag("given")) {
    console.log(JSON.stringify(writeConsent(id, { consent: "given", date: today, revoked: "false" }), null, 2))
    process.exit(0)
  }
  const c = writeConsent(id, { revoked: "true", revoked_at: today })
  const roots = ["hogwarts", "mkan", "kun", "souq", "shifa", "marketing", "codebase"].map((r) => join(homedir(), r))
  const hits = []
  for (const root of roots) {
    if (!existsSync(root)) continue
    const out = spawnSync("find", [root, "-name", "media-manifest.json", "-not", "-path", "*/node_modules/*"], { encoding: "utf8" }).stdout.trim()
    for (const f of out ? out.split("\n") : []) {
      for (const [k, v] of Object.entries(JSON.parse(readFileSync(f, "utf8")))) if (v.voice === id) hits.push(`${f} → ${k}`)
    }
  }
  console.log(JSON.stringify({ consent: c, reRenderCaptionsOnly: hits }, null, 2))
  process.exit(0)
}

// --- library / pick (ElevenLabs) --------------------------------------------------------------
if (sub === "library") {
  const out = arg("out")
  if (!out) throw new Error("usage: voice library --out <dir> [--lang ar] [--gender female] [--count 8]")
  console.log(JSON.stringify(await library({ key: elevenKey(), out, lang: arg("lang", "ar"), gender: arg("gender"), count: Number(arg("count", "8")) }), null, 2))
  process.exit(0)
}
if (sub === "pick") {
  console.log(JSON.stringify(await pick(rest[0], { key: elevenKey(), id: arg("id"), owner: arg("owner"), name: arg("name"), by: arg("by"), date: today }), null, 2))
  process.exit(0)
}

// --- gen ------------------------------------------------------------------------------------
if (sub === "gen") {
  const scriptFile = rest[0]
  const out = arg("out")
  if (!scriptFile || !out) throw new Error("usage: voice gen <script.json> --out <dir> [--retries 3]")
  const script = JSON.parse(readFileSync(scriptFile, "utf8"))
  // Where the narration goes says whose it is: a film of Sajiyah is Sajiyah's with or without --brand.
  const brand = brandOf(out) ?? arg("brand", script.brand)
  const eleven = arg("engine", script.engine) === "elevenlabs" || (!arg("engine", script.engine) && !!picked(brand))
  const chosen = eleven ? picked(brand) : null
  if (eleven && !chosen) throw new Error(`voice: nobody has picked an ElevenLabs voice for ${brand || "this brand (--brand is missing)"}. Listen first (voice library --out <dir>), then a person picks: voice pick ${brand || "<brand>"} --id … --owner … --name … --by <login>`)
  // The narration is paid by the character: a film's waits for its signed script.
  if (eleven) (await import(join(KUN_DIR, "scripts/lib/film-ready.mjs"))).scriptSigned(resolve(out))
  // Sajiyah allows no Gemini, and a stand-in voice would be heard as the brand's own.
  if (brand === "sajiyah" && !eleven) throw new Error("voice: sajiyah is read only by its picked ElevenLabs voice")
  const id = chosen ? chosen.name : arg("voice", script.voice || (arg("engine") === "gemini" || script.engine === "gemini" || (script.dialect && !["msa", "neutral"].includes(script.dialect) && arg("engine") !== "chatterbox") ? "Charon" : "house-ar"))
  const lang = script.lang || "ar"
  const lines = script.lines.map((l) => (typeof l === "string" ? l : l.text))
  mkdirSync(out, { recursive: true })
  const dialect = arg("dialect", script.dialect)
  const styleText = arg("style", script.style)
  const wantsDialect = lang === "ar" && !!dialect && !["msa", "neutral"].includes(dialect)
  const forced = arg("engine")
  const engine = forced || (wantsDialect && script.engine !== "gemini" ? "gemini" : script.engine)
  const gemini = !eleven && engine === "gemini"
  if (wantsDialect && eleven) console.error(`voice: "${dialect}" is not something ElevenLabs is told — the picked voice reads in its own accent`)
  else if (wantsDialect && !gemini) console.error(`voice: dialect "${dialect}" cannot be applied on Chatterbox (engine forced) — the line is read in the reference voice's own accent`)
  const DIALECTS = { saudi: "Speak in a calm Saudi Arabic dialect (Gulf/Najdi accent), not Modern Standard Arabic.", egyptian: "Speak in a calm Egyptian Arabic dialect (Cairene accent), not Modern Standard Arabic.", sudanese: "Speak in a calm, plain Sudanese Arabic dialect, the way a Sudanese person speaks, not Modern Standard Arabic.", msa: "Speak in clear Modern Standard Arabic (fusha).", neutral: "" }
  const styleFull = gemini ? [lang === "ar" && dialect ? DIALECTS[dialect] ?? `Speak in ${dialect} Arabic.` : "", styleText].filter(Boolean).join(" ") || undefined : styleText
  const GEMINI_MODEL = arg("model", script.model || process.env.MEDIA_GEMINI_TTS || "gemini-3.8-flash-tts")
  const result = { voice: id, engine: eleven ? "elevenlabs" : gemini ? "gemini" : "chatterbox", model: eleven ? chosen.model : gemini ? GEMINI_MODEL : MODEL, lang, dialect: dialect || null, style: styleFull || null, dialectApplied: !wantsDialect ? null : gemini, generated: new Date().toISOString(), lines: lines.map((text, i) => ({ i, text, file: null, ok: false, tries: 0 })) }
  const c = eleven ? { ok: true, speaker: `ElevenLabs voice ${chosen.name}, picked by ${chosen.by} (AI)` } : gemini ? { ok: true, speaker: `Google stock voice ${id} (AI)` } : consent(id)
  if (!c.ok) {
    Object.assign(result, { captionsOnly: true, reason: `voice ${id}: ${c.reason}`, okRatio: 0 })
    writeFileSync(join(out, "voice.json"), JSON.stringify(result, null, 2))
    console.log(JSON.stringify({ captionsOnly: true, reason: result.reason }))
    process.exit(0)
  }
  result.speaker = c.speaker
  const B = budgets()
  const retries = Number(arg("retries", "3"))
  const work = join(out, ".work")
  mkdirSync(work, { recursive: true })
  for (let t = 1; t <= retries; t++) {
    const pending = result.lines.filter((l) => !l.ok)
    if (!pending.length) break
    const items = pending.map((l) => ({ id: `line-${String(l.i + 1).padStart(2, "0")}-t${t}`, text: l.text }))
    let gen
    if (eleven) {
      const made = await elevenLines(items.map((it) => it.text), { key: elevenKey(), voice: chosen, lang, attempt: t, cache: TTS_CACHE })
      result.characters = (result.characters || 0) + made.characters
      gen = items.map((it, k) => ({ id: it.id, ok: true, file: made.files[k] }))
    } else if (gemini) {
      try {
        const files = await geminiLines(items.map((it) => it.text), { model: GEMINI_MODEL, voice: id, style: styleFull, attempt: t, take: t === 1 ? arg("take") : undefined })
        gen = items.map((it, k) => ({ id: it.id, ok: true, file: files[k] }))
      } catch (e) {
        // the daily quota and an unsplittable take are not per-line failures — another round would just
        // spend another request; stop and say so
        if (/daily free quota|batch split/.test(e.message)) throw e
        gen = items.map((it) => ({ id: it.id, ok: false, error: e.message }))
      }
    } else {
      const job = join(work, `job-${t}.json`)
      writeFileSync(job, JSON.stringify({ model: MODEL, lang, ref: join(c.dir, "reference.wav"), out: work, items }))
      gen = JSON.parse(sh(PY, [join(here, "tts_batch.py"), job]).trim().split("\n").pop())
    }
    const made = []
    for (const g of gen) {
      const l = result.lines[Number(/line-(\d+)/.exec(g.id)[1]) - 1]
      l.tries = t
      if (!g.ok) { l.error = g.error; continue }
      const clean = join(work, `${g.id}.clean.wav`)
      ffmpeg(["-i", g.file, "-af", "silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.08,areverse,silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.12,areverse", "-ar", "48000", "-ac", "1", clean])
      made.push({ l, clean })
    }
    if (!made.length) continue
    // one whisper load for the whole round (the CLI's multi-file mode overwrites its own outputs)
    const ajob = join(work, `asr-${t}.json`)
    writeFileSync(ajob, JSON.stringify({ model: WHISPER, lang, files: made.map((m) => m.clean) }))
    const heardBy = JSON.parse(sh(WPY, [join(here, "asr_batch.py"), ajob]).trim().split("\n").pop())
    for (const { l, clean } of made) {
      const heard = heardBy[clean] || ""
      const dur = probe(clean).duration
      // Calm tutorial narration runs ~7–9 normalised Arabic letters a second; the window only has to
      // catch a cut-off line (far too short) or a runaway/looping one (far too long).
      const expected = normAr(l.text).length / 10
      const ratio = expected ? dur / expected : 0
      const e = cer(...numbersAside(l.text, heard))
      const ok = e <= B.voice_cer_max && ratio >= 0.5 && ratio <= 2.0
      if (ok || l.cer === undefined || e < l.cer) Object.assign(l, { candidate: clean, heard, cer: +e.toFixed(3), duration: +dur.toFixed(2), ratio: +ratio.toFixed(2) })
      if (ok) {
        const final = join(out, `line-${String(l.i + 1).padStart(2, "0")}.wav`)
        ffmpeg(["-i", clean, "-c:a", "pcm_s16le", final])
        Object.assign(l, { ok: true, file: final })
      }
    }
  }
  const okCount = result.lines.filter((l) => l.ok).length
  result.okRatio = +(okCount / result.lines.length).toFixed(2)
  result.captionsOnly = result.okRatio < 0.75
  if (result.captionsOnly) result.reason = `only ${okCount}/${result.lines.length} lines passed the gate`
  for (const l of result.lines) delete l.candidate
  writeFileSync(join(out, "voice.json"), JSON.stringify(result, null, 2))
  console.log(JSON.stringify({ voice: id, ok: okCount, of: result.lines.length, captionsOnly: result.captionsOnly, lines: result.lines.map(({ i, ok, cer: e, ratio, tries }) => ({ i, ok, cer: e, ratio, tries })) }, null, 2))
  process.exit(0)
}

// --- mix ------------------------------------------------------------------------------------
if (sub === "mix") {
  const vfile = rest[0]
  const cuesFile = arg("cues"), out = arg("out"), duration = Number(arg("duration"))
  if (!vfile || !cuesFile || !out || !duration) throw new Error("usage: voice mix <voice.json> --cues <cues.json> --duration S --out <file.wav> [--lufs -16] [--lead 0.25]")
  const v = JSON.parse(readFileSync(vfile, "utf8"))
  const cues = JSON.parse(readFileSync(cuesFile, "utf8"))
  const lead = Number(arg("lead", "0.25")), lufs = Number(arg("lufs", "-16"))
  const placed = []
  const warnings = []
  let cursor = 0
  v.lines.forEach((l, i) => {
    if (!l.ok || !cues[i]) return
    let at = Number(cues[i].start) + lead
    if (at < cursor + 0.15) { warnings.push(`line ${i + 1} would overlap the previous one by ${(cursor + 0.15 - at).toFixed(2)}s — hold the frame longer before caption ${i + 1}`); at = cursor + 0.15 }
    const end = at + l.duration
    const next = cues[i + 1] ? Number(cues[i + 1].start) : duration
    if (end > next + 0.4) warnings.push(`line ${i + 1} runs ${(end - next).toFixed(2)}s past caption ${i + 2}`)
    placed.push({ i, file: l.file, at: +at.toFixed(3), end: +end.toFixed(3) })
    cursor = end
  })
  if (!placed.length) throw new Error("no usable lines to mix")
  const inputs = placed.flatMap((p) => ["-i", p.file])
  const delays = placed.map((p, k) => `[${k}:a]adelay=${Math.round(p.at * 1000)}:all=1[a${k}]`).join(";")
  const join_ = placed.length === 1 ? "[a0]anull" : `${placed.map((_, k) => `[a${k}]`).join("")}amix=inputs=${placed.length}:normalize=0:dropout_transition=0`
  const tmp = join(tmpdir(), `mix-${process.pid}.wav`)
  ffmpeg([...inputs, "-filter_complex", `${delays};${join_},apad,atrim=0:${duration}[m]`, "-map", "[m]", "-ar", "48000", "-ac", "1", tmp])
  // two-pass loudnorm to the web/social target
  const m = spawnSync(FFMPEG, ["-hide_banner", "-nostats", "-i", tmp, "-af", `loudnorm=I=${lufs}:TP=-1.5:LRA=11:print_format=json`, "-f", "null", "-"], { encoding: "utf8" }).stderr
  const j = JSON.parse(m.slice(m.lastIndexOf("{"), m.lastIndexOf("}") + 1))
  ffmpeg(["-i", tmp, "-af", `loudnorm=I=${lufs}:TP=-1.5:LRA=11:measured_I=${j.input_i}:measured_TP=${j.input_tp}:measured_LRA=${j.input_lra}:measured_thresh=${j.input_thresh}:offset=${j.target_offset}:linear=true`, "-ar", "48000", "-ac", "1", "-c:a", "pcm_s16le", out])
  console.log(JSON.stringify({ out, placed, warnings }, null, 2))
  process.exit(0)
}

console.error("usage: voice <status|record|consent|gen|mix|revoke> … (see header)")
process.exit(2)
