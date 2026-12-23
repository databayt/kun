// mkan.test.mjs — node --test .claude/scripts/mkan.test.mjs. Fakes only: nothing here starts a job or touches a page.
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { act, list, plainReason, posts, scrub, shapePhotos } from "./mkan.mjs"

const PHONE = "+250 788 123 456"
const HANDLE = "@broker.kigali"

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mkan-"))
  const data = path.join(root, "scripts", "crm", ".data")
  const day = path.join(data, "tiktok-post", "2026-12-23")
  fs.mkdirSync(day, { recursive: true })
  fs.mkdirSync(path.join(data, "tiktok"), { recursive: true })
  const write = (file, v) => fs.writeFileSync(file, typeof v === "string" ? v : JSON.stringify(v))
  const dirty = { district: PHONE, hostSourceId: HANDLE, brokerName: "Jean Broker", waLine: PHONE }
  write(path.join(data, "tiktok-post", "posted.json"), {
    K1: { ...dirty, postedAt: "2026-12-23T06:00:00Z", url: "https://www.tiktok.com/@mkan.rw/video/11", views: 40 },
    K9: { ...dirty, postedAt: "2026-12-01T06:00:00Z" },
  })
  write(path.join(day, "queue.json"), [1, 2, 3, 4, 5].map((id) => ({ ...dirty, id, code: `K${id}` })))
  write(path.join(day, "uploads.json"), { K1: "2026-12-23T06:00:00Z" })
  write(path.join(day, "pending.json"), {})
  write(path.join(day, "K2.mp4"), "")
  write(path.join(day, "K2.txt"), `call ${PHONE}`)
  write(path.join(day, "K3.rejected"), `2026-12-23T07:00:00Z added text still on it after cleaning: Jean Broker ${PHONE} ${HANDLE}\n`)
  write(path.join(data, "tiktok", "cadence.json"), { cap: 5, changedAt: 1 })
  return root
}

const ROWS = [
  { key: "mkan-home-sweep", repo: "databayt/mkan", state: "red", why: `failed for ${HANDLE} ${PHONE}`, actions: ["run", "pause", "log"] },
  { key: "hermes:mkan-tiktok-post", repo: "databayt/mkan", state: "ok", actions: ["run"] },
  { key: "social-drafts", repo: "databayt/kun", state: "ok" },
]

function fake(mkan, over = {}) {
  const calls = []
  return {
    calls,
    mkan,
    state: path.join(mkan, "state"),
    cap: null,
    now: () => new Date("2026-12-23T12:00:00Z"),
    exec: async (cmd, argv) => {
      calls.push([cmd, ...argv])
      if (cmd === "pnpm") return { ok: false, out: "", err: "boom" }
      return { ok: true, out: JSON.stringify(argv[1] === "list" ? ROWS : { ok: true }), err: "" }
    },
    detach: async (cmd, argv) => void calls.push(["detach", cmd, ...argv]),
    ...over,
  }
}

test("posts: today's posts and queue, the cap, and nothing personal", () => {
  const p = posts(fake(fixture()))
  assert.equal(p.perDay, 5)
  assert.deepEqual(p.posted, [{ ref: "K1", at: "2026-12-23T06:00:00Z", url: "https://www.tiktok.com/@mkan.rw/video/11", views: 40 }])
  assert.deepEqual(p.queue.map((q) => [q.ref, q.state]), [["K2", "ready"], ["K3", "refused"], ["K4", "waiting"], ["K5", "waiting"]])
  assert.deepEqual(p.failure, { ref: "K3", why: "the text could not be cleaned" })
  assert.doesNotMatch(JSON.stringify(p), /788|broker\.kigali|Jean/)
})

test("a part that fails answers {error} and the others still answer", async () => {
  const out = await list(fake(fixture()))
  assert.deepEqual(out.photos, { error: "boom" })
  assert.equal(out.posts.day, "2026-12-23")
  assert.deepEqual(out.jobs.map((j) => j.key), ["mkan-home-sweep", "hermes:mkan-tiktok-post"])
  assert.doesNotMatch(JSON.stringify(out.jobs), /788|broker\.kigali/)
})

test("photos are read defensively", () => {
  const p = shapePhotos({ homes: 3, last: [{ ref: "K7", status: "error", why: "Command failed: /x/python" }, { ref: "bad" }, { ref: "K8", urls: ["https://cdn.databayt.org/a.jpg", "https://evil/x"] }] })
  assert.deepEqual([p.running, p.live, p.last.length, p.last[0].why, p.last[0].urls, p.last[0].board], [false, 0, 2, "the photo step failed", [], null])
  assert.deepEqual(p.last[1].urls, ["https://cdn.databayt.org/a.jpg"])
  assert.throws(() => shapePhotos({}))
})

test("act: the argv of each verb; --dry-run runs nothing", async () => {
  const ctx = fake(fixture())
  const dry = async (v, a) => (await act(ctx, v, a, { dry: true })).commands[0].slice(1)
  assert.deepEqual(await dry("make", "K7510"), ["-s", "tt:photos", "--id=K7510", "--apply"])
  assert.deepEqual(await dry("batch"), ["-s", "tt:photos", "--limit=60", "--apply"])
  assert.deepEqual(await dry("undo", "K7510"), ["-s", "tt:photos", "--remove=K7510", "--apply"])
  assert.equal(ctx.calls.length, 0)
  assert.deepEqual((await dry("post")).slice(1, 3), ["run", "hermes:mkan-tiktok-post"])
  assert.deepEqual(ctx.calls.map((c) => c[2]), ["list"], "only the read that checks the key")
})

test("act: a bad code or a job that is not Mkan's is refused before anything runs", async () => {
  const ctx = fake(fixture())
  for (const [v, a] of [["make"], ["make", "K7510;rm"], ["make", "K12345678"], ["undo", "--apply"], ["batch", "K1"], ["run", "social-drafts"], ["pause", "--json"], ["nuke"]]) {
    assert.equal((await act(ctx, v, a)).ok, false, `${v} ${a}`)
  }
  assert.ok(ctx.calls.every((c) => c[0] !== "detach" && c[2] === "list"))
})

test("act: make starts detached, run goes through jobs.mjs, log is scrubbed", async () => {
  const ctx = fake(fixture())
  assert.equal((await act(ctx, "make", "K7")).started, true)
  assert.deepEqual(ctx.calls[0], ["detach", "pnpm", "-s", "tt:photos", "--id=K7", "--apply"])
  assert.equal((await act(ctx, "pause", "mkan-home-sweep")).ok, true)
  assert.deepEqual(ctx.calls.at(-1).slice(2), ["pause", "mkan-home-sweep", "--json"])
  fs.mkdirSync(ctx.state, { recursive: true })
  fs.writeFileSync(path.join(ctx.state, "photos.log"), `K7: asked ${PHONE} on 2026-12-23`)
  assert.deepEqual((await act(ctx, "log")).lines, ["K7: asked … on 2026-12-23"])
})

test("scrub and plain reasons", () => {
  assert.equal(scrub(`see https://x.y/z ${HANDLE} 0788123456`), "see … … …")
  assert.equal(plainReason("cannot be cleaned without blur: added text covers 18%"), "too much text on the video")
  assert.equal(plainReason("something Jean said"), "it failed (see the job's log)")
})
