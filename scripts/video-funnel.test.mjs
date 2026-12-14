// node --test scripts/video-funnel.test.mjs
import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { diffVideo, filmFrom, link, nextVideo, onCdn, show, validateLink, withVideo } from "./video-funnel.mjs"

const good = {
  id: "hogwarts-intro-introduction-v001", variant: "sd-ar", version: "V001", shipped: true, approved: true,
  url: "https://cdn.databayt.org/hogwarts/video/introduction/main/sd-ar/fb-9x16.mp4",
  poster: "https://cdn.databayt.org/hogwarts/video/introduction/main/sd-ar/poster.webp", seconds: 61.4,
}
const before = { id: "promo-ar@v2", url: "https://cdn.databayt.org/balqalam/promo/balqalam-promo-ar-v2.mp4", poster: "https://cdn.databayt.org/balqalam/promo/balqalam-promo-ar.jpg", seconds: 120 }
const variants = () => ({ note: "keep", messages: [{ id: "m1", body: "hi {video}" }], media: { video: before } })

test("onCdn accepts only https on the CDN host", () => {
  assert.equal(onCdn(good.url), true)
  assert.equal(onCdn("http://cdn.databayt.org/a.mp4"), false)
  assert.equal(onCdn("https://cdn.databayt.org.evil.example/a.mp4"), false)
  assert.equal(onCdn("not a url"), false)
})

test("validateLink: each refusal has its own reason", () => {
  assert.equal(validateLink(good).ok, true)
  assert.match(validateLink({ ...good, shipped: false }).reason, /not shipped/)
  assert.match(validateLink({ ...good, url: "https://evil.example/a.mp4" }).reason, /cdn\.databayt\.org/)
  assert.match(validateLink({ ...good, approved: false }).reason, /approved version gate/)
  assert.match(validateLink({ ...good, poster: null }).reason, /no poster/)
  assert.match(validateLink({ ...good, poster: "https://evil.example/p.jpg" }).reason, /poster is not on/)
  assert.match(validateLink({ ...good, seconds: NaN }).reason, /length/)
})

test("nextVideo: id is film@variant@revision, seconds rounded, key order kept", () => {
  const v = nextVideo(good)
  assert.equal(v.id, "hogwarts-intro-introduction-v001@sd-ar@v001")
  assert.deepEqual(Object.keys(v), ["id", "url", "poster", "seconds"])
  assert.equal(v.seconds, 61)
})

test("diffVideo marks changed lines and says when nothing changes", () => {
  const d = diffVideo(before, nextVideo(good), "x.json")
  assert.match(d, /^-  "id": "promo-ar@v2",$/m)
  assert.match(d, /^\+  "id": "hogwarts-intro-introduction-v001@sd-ar@v001",$/m)
  assert.match(diffVideo(before, before), /\(no change\)/)
})

test("filmFrom reads the ledger answer and the shipped record", () => {
  const status = { id: good.id, version: "V001", gates: { version: { by: "a" } }, variants: [{ id: "sd-ar", stages: { cdn: "done", approval: "done" } }, { id: "sd-en", stages: { cdn: "todo", approval: "todo" } }] }
  const project = { cdn: { variants: { "sd-ar": { version: "V001", seconds: 61, urls: { mp4: good.url, poster: good.poster } } } } }
  const f = filmFrom(status, project, "sd-ar")
  assert.deepEqual([f.shipped, f.approved, f.url, f.poster, f.seconds], [true, true, good.url, good.poster, 61])
  assert.equal(filmFrom(status, project, "sd-en").shipped, false)
  assert.equal(filmFrom({ ...status, gates: { version: null } }, project, "sd-ar").approved, false)
})

test("link: dry run writes nothing; --apply changes only media.video, in a copy", () => {
  const dir = mkdtempSync(join(tmpdir(), "vf-"))
  const f = join(dir, "variants.json")
  writeFileSync(f, JSON.stringify(variants(), null, 2) + "\n")
  const read = () => good
  const dry = link({ id: good.id, variant: "sd-ar", funnel: f, read })
  assert.equal(dry.ok, true)
  assert.equal(dry.wrote, false)
  assert.match(dry.text, /dry run/)
  assert.deepEqual(JSON.parse(readFileSync(f, "utf8")), variants())
  const done = link({ id: good.id, variant: "sd-ar", funnel: f, apply: true, read })
  assert.equal(done.wrote, true)
  const after = JSON.parse(readFileSync(f, "utf8"))
  assert.deepEqual(after.media.video, nextVideo(good))
  assert.deepEqual({ ...after, media: null }, { ...variants(), media: null })
  assert.equal(readFileSync(f, "utf8").endsWith("}\n"), true)
  assert.deepEqual(withVideo(variants(), before), variants())
})

test("link refuses and writes nothing: not shipped, other brand without --funnel, unknown film", () => {
  const dir = mkdtempSync(join(tmpdir(), "vf-"))
  const f = join(dir, "variants.json")
  writeFileSync(f, JSON.stringify(variants()))
  const r = link({ id: good.id, variant: "sd-ar", funnel: f, apply: true, read: () => ({ ...good, shipped: false }) })
  assert.equal(r.ok, false)
  assert.equal(r.wrote, false)
  assert.deepEqual(JSON.parse(readFileSync(f, "utf8")), variants())
  assert.match(link({ id: "mkan-x-y-v001", variant: "a", read: () => ({ ...good, id: "mkan-x-y-v001" }) }).text, /pass --funnel/)
  assert.match(link({ id: "nope", variant: "a", read: () => { throw new Error("no film nope in the ledger") } }).text, /no film nope/)
})

test("show prints media.video and the HEAD answer, or skips it offline", async () => {
  const dir = mkdtempSync(join(tmpdir(), "vf-"))
  const f = join(dir, "variants.json")
  writeFileSync(f, JSON.stringify(variants()))
  assert.match((await show({ funnel: f, offline: true })).text, /not checked/)
  assert.match((await show({ funnel: f, head: async () => "200 video/mp4" })).text, /URL: 200 video\/mp4/)
  assert.match((await show({ funnel: join(dir, "none.json") })).text, /no funnel file/)
})

test("filmFrom reads the record `produce ship` writes: durationSec, and the web rendition before the master", async () => {
  const { filmFrom } = await import("./video-funnel.mjs")
  const status = { id: "f", version: "V001", gates: { version: { by: "x" } }, variants: [{ id: "sd-ar", stages: { cdn: "done", approval: "done" } }] }
  const urls = { mp4: "https://cdn.databayt.org/b/video/t/s/sd-ar/fb-9x16.mp4", web: "https://cdn.databayt.org/b/video/t/s/sd-ar/web-720.mp4", poster: "https://cdn.databayt.org/b/video/t/s/sd-ar/poster.webp" }
  const film = filmFrom(status, { cdn: { variants: { "sd-ar": { version: "V001", durationSec: 87, urls } } } }, "sd-ar")
  assert.equal(film.seconds, 87)
  assert.equal(film.url, urls.web)
  assert.equal(film.shipped && film.approved, true)
  const { web, ...noWeb } = urls
  assert.equal(filmFrom(status, { cdn: { variants: { "sd-ar": { version: "V001", durationSec: 87, urls: noWeb } } } }, "sd-ar").url, urls.mp4)
})
