import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { applyChanges, resolvePath } from "../../../scripts/sales/funnel-apply.mjs";
import type { Profile } from "./profiles";
import type { Store } from "./sales";
import { FUNNELS, OPENER_FILES } from "./sales-words-data";
import {
  MAX_SUGGESTIONS,
  addSuggestion,
  compileFunnel,
  compileFunnels,
  decideSuggestion,
  deleteSuggestion,
  funnelText,
  laneItems,
  listSuggestions,
  openersFor,
  suggestSchema,
  variantItems,
  type SuggestInput,
} from "./sales-words";

const ROOT = path.resolve(__dirname, "../../..");
const SALES = path.join(ROOT, "departments/sales");
const profile = (o: Partial<Profile> = {}): Profile => ({ login: "x", github: "x", name: "X", os: "", department: null, departments: ["sales"], repos: [], catalog: "profile", ...o });
const owner = profile({ engine: true });

/** A map store. With `race`, `mutate` lets another writer slip in between its read and its write the given number of times. */
function mapStore(race = 0): Store & { data: Map<string, unknown>; lost: number } {
  const data = new Map<string, unknown>();
  const s = {
    data,
    lost: 0,
    get: async (k: string) => data.get(k) ?? null,
    set: async (k: string, v: unknown) => void data.set(k, v),
    mutate: async (k: string, fn: (c: unknown) => unknown, by: string) => {
      for (let i = 0; i < 8; i++) {
        const cur = data.get(k) ?? null;
        const next = fn(cur);
        if (s.lost < race) {
          s.lost++;
          // another caller wrote first: the version we read is stale, so we must read again
          const list = Array.isArray(cur) ? cur : [];
          data.set(k, [...list, { id: `00000000-0000-4000-8000-00000000000${s.lost}`, target: { kind: "opener", id: "other@1" }, before: "", body: "o", by: "other", at: `2026-01-0${s.lost}T00:00:00Z`, state: "waiting" }]);
          continue;
        }
        if (next !== undefined) data.set(k, next);
        void by;
        return;
      }
      throw new Error("busy");
    },
  };
  return s;
}

const VARIANTS = { variants: [{ id: "email-ar@4", lane: "email", lang: "ar", active: true, angle: "question", body: ["مرحبًا {school}", "{deck}"] }, { id: "wa-ar@1", lane: "whatsapp", lang: "ar", active: false, body: ["x"] }, { id: "bad" }] };
const opener = (body: string, id = "email-ar@4"): SuggestInput => ({ target: { kind: "opener", id }, before: "مرحبًا {school}\n{deck}", body });
const fOpener = (body: string, before = funnelText("hogwarts", "opener.en") ?? ""): SuggestInput => ({ target: { kind: "funnel", brand: "hogwarts", path: "opener.en" }, before, body });

describe("compiled in, and the same as the files", () => {
  it("holds the newest funnel version of each brand", () => {
    for (const brand of Object.keys(FUNNELS)) {
      const files = fs.readdirSync(path.join(SALES, "funnel", brand)).map((f) => /^v(\d+)\.json$/.exec(f)).filter(Boolean).map((m) => Number(m![1]));
      const newest = Math.max(...files);
      expect(FUNNELS[brand].version, brand).toBe(newest);
      expect(FUNNELS[brand], brand).toEqual(JSON.parse(fs.readFileSync(path.join(SALES, "funnel", brand, `v${newest}.json`), "utf8")));
    }
    expect(Object.keys(FUNNELS).sort()).toEqual(fs.readdirSync(path.join(SALES, "funnel")).sort());
  });
  it("holds every opener file", () => {
    const onDisk = fs.readdirSync(path.join(SALES, "openers")).flatMap((b) => fs.readdirSync(path.join(SALES, "openers", b)).map((f) => `${b}/${f.replace(/\.json$/, "")}`));
    const held = Object.entries(OPENER_FILES).flatMap(([b, lanes]) => Object.keys(lanes).map((l) => `${b}/${l}`));
    expect(held.sort()).toEqual(onDisk.sort());
  });
});

describe("the funnel", () => {
  it("compiles hogwarts v2 with its eight stages, each part a path, a bilingual label, a language and the lines joined", () => {
    const d = compileFunnel("hogwarts");
    expect(d.version).toBe(2);
    expect(d.stages).toHaveLength(8);
    const opener = d.stages[0];
    expect(opener.id).toBe("opener");
    expect(opener.goal.en).toBeTruthy();
    const en = opener.parts.find((p) => p.path === "opener.en")!;
    expect(en.text).toBe(FUNNELS.hogwarts.stages[0].en.join("\n"));
    expect(en.lang).toBe("en");
    expect(opener.parts.some((p) => /^opener\.silence\.0\.(ar|en)$/.test(p.path))).toBe(true);
    for (const p of opener.parts) expect(p.label.en && p.label.ar).toBeTruthy();
  });
  it("every path of every brand is unique and found again by the apply script's resolver, with the same text", () => {
    for (const d of compileFunnels()) {
      const seen = new Set<string>();
      for (const st of d.stages)
        for (const p of st.parts) {
          expect(seen.has(p.path), `${d.brand} ${p.path}`).toBe(false);
          seen.add(p.path);
          const at = resolvePath(FUNNELS[d.brand], p.path);
          expect(at, `${d.brand} ${p.path}`).not.toBeNull();
          const v = at!.holder[at!.lang];
          expect(Array.isArray(v) ? v.join("\n") : v, `${d.brand} ${p.path}`).toBe(p.text);
        }
      expect(seen.size, d.brand).toBeGreaterThan(8);
    }
  });
  it("an edit applied by the script changes only that text and the version", () => {
    const d = compileFunnel("mkan");
    const p = d.stages[0].parts[0];
    const r = applyChanges(FUNNELS.mkan, [{ id: "1", path: p.path, before: p.text, body: `${p.text}\nx` }]);
    expect(r.doc.version).toBe(FUNNELS.mkan.version + 1);
    const back = resolvePath(r.doc, p.path)!;
    back.holder[back.lang] = Array.isArray(back.holder[back.lang]) ? p.text.split("\n") : p.text;
    expect({ ...r.doc, version: FUNNELS.mkan.version }).toEqual(FUNNELS.mkan);
  });
  it("carries no phone or email", () => {
    expect(JSON.stringify(compileFunnels())).not.toMatch(/@[a-z0-9-]+\.[a-z]{2,}|\+?\d{9,}/i);
  });
});

describe("the message blanks", () => {
  it("lets an opener use {price} and {line}", async () => {
    const r = await addSuggestion(mapStore(), opener("مرحبًا {school}\n{price} {deck}\n{line}"), "mate", VARIANTS);
    expect(r.ok).toBe(true);
  });
});

describe("the openers", () => {
  it("the hogwarts schools are the pushed variants, active first, lane = channel", () => {
    const items = openersFor("hogwarts", VARIANTS);
    const schools = items.filter((i) => i.lane === "schools");
    expect(schools.map((i) => i.id)).toEqual(["email-ar@4", "wa-ar@1"]);
    expect(schools[0]).toEqual({ brand: "hogwarts", lane: "schools", id: "email-ar@4", lang: "ar", channel: "email", angle: "question", active: true, text: "مرحبًا {school}\n{deck}" });
    expect(items.filter((i) => i.lane !== "schools").every((i) => i.active === null)).toBe(true);
    expect(items[0].active).toBe(true);
  });
  it("without a pushed state the school openers are absent and the lane files still answer", () => {
    expect(variantItems(null)).toEqual([]);
    expect(openersFor("mkan", null).every((i) => i.brand === "mkan")).toBe(true);
    expect(openersFor("mkan", null).length).toBeGreaterThan(10);
    expect(new Set(openersFor(null, null).map((i) => i.brand))).toEqual(new Set(["hogwarts", "mkan", "kun", "databayt"]));
    expect(laneItems("hogwarts").some((i) => i.lane === "groups" && i.channel === "email")).toBe(true);
  });
});

describe("suggestions", () => {
  const t0 = new Date("2026-12-21T10:00:00Z");
  it("validates the shape: a target, 1..4000 chars, no control characters", () => {
    const ok = suggestSchema.safeParse(opener("hi {school}"));
    expect(ok.success).toBe(true);
    for (const bad of [{ ...opener("x"), body: "" }, { ...opener("x"), body: "x".repeat(4001) }, { ...opener("x"), body: "a\u0000b" }, { ...opener("x"), target: { kind: "opener", id: "../x" } }, { ...opener("x"), target: { kind: "funnel", brand: "zzz", path: "opener.en" } }, { ...opener("x"), extra: 1 }])
      expect(suggestSchema.safeParse(bad).success).toBe(false);
    expect(suggestSchema.safeParse(opener("two\nlines\ttab")).success).toBe(true);
  });
  it("an opener: only {school} {video} {deck}; an unknown id is refused", async () => {
    const s = mapStore();
    expect((await addSuggestion(s, opener("hi {school} {video} {deck}"), "ali", VARIANTS, t0)).ok).toBe(true);
    expect(await addSuggestion(s, opener("hi {name}"), "ali", VARIANTS, t0)).toMatchObject({ ok: false, error: "bad_blank", status: 400, blank: "name" });
    expect(await addSuggestion(s, opener("hi", "nope@1"), "ali", VARIANTS, t0)).toMatchObject({ ok: false, error: "bad_target" });
    expect(await addSuggestion(s, opener("hi"), "ali", null, t0)).toMatchObject({ ok: false, error: "bad_target" });
  });
  it("a funnel text: the file's placeholders or one the text already has; before must be what the file says now", async () => {
    const s = mapStore();
    const now = funnelText("hogwarts", "opener.en")!;
    expect((await addSuggestion(s, fOpener(`${now}\n{students}`), "ali", null, t0)).ok).toBe(true);
    expect(await addSuggestion(s, fOpener("hi {ghost}"), "ali", null, t0)).toMatchObject({ ok: false, error: "bad_blank", blank: "ghost" });
    expect(await addSuggestion(s, fOpener("hi", "old text"), "ali", null, t0)).toMatchObject({ ok: false, error: "stale_before", status: 409 });
    expect(await addSuggestion(s, { ...fOpener("hi"), target: { kind: "funnel", brand: "hogwarts", path: "opener.silence.99.en" } }, "ali", null, t0)).toMatchObject({ ok: false, error: "bad_target" });
  });
  it("a new one by the same person for the same target replaces their waiting one; others' stay", async () => {
    const s = mapStore();
    let n = 0;
    const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
    await addSuggestion(s, opener("one"), "ali", VARIANTS, new Date(t0.getTime() + 1), id);
    await addSuggestion(s, opener("two"), "moed", VARIANTS, new Date(t0.getTime() + 2), id);
    await addSuggestion(s, opener("three"), "ali", VARIANTS, new Date(t0.getTime() + 3), id);
    expect((await listSuggestions(s)).map((x) => [x.by, x.body])).toEqual([["ali", "three"], ["moed", "two"]]);
  });
  it("keeps at most 200, dropping decided ones before waiting ones", async () => {
    const s = mapStore();
    const mk = (i: number, state: string) => ({ id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, target: { kind: "opener", id: `o${i}@1` }, before: "", body: "b", by: `u${i}`, at: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(), state });
    s.data.set("sales:suggestions", [...Array.from({ length: MAX_SUGGESTIONS }, (_, i) => mk(i + 1, i === 0 ? "accepted" : "waiting"))]);
    await addSuggestion(s, opener("new"), "zed", VARIANTS, t0);
    const all = await listSuggestions(s);
    expect(all).toHaveLength(MAX_SUGGESTIONS);
    expect(all.some((x) => x.state === "accepted")).toBe(false);
    expect(all[0].by).toBe("zed");
  });
  it("a write that lost a race is applied again on top of the other writer's, not over it", async () => {
    const s = mapStore(2);
    const r = await addSuggestion(s, opener("mine"), "ali", VARIANTS, t0);
    expect(r.ok).toBe(true);
    const all = await listSuggestions(s);
    expect(s.lost).toBe(2);
    expect(all.map((x) => x.by).sort()).toEqual(["ali", "other", "other"].sort());
  });
  it("decide: waiting only; the second answer is a 409; a missing one a 404", async () => {
    const s = mapStore();
    const r = await addSuggestion(s, opener("mine"), "ali", VARIANTS, t0);
    const id = (r as { suggestion: { id: string } }).suggestion.id;
    const done = await decideSuggestion(s, id, "accepted", "abdout", " fine ", t0);
    expect(done).toMatchObject({ ok: true, suggestion: { state: "accepted", decidedBy: "abdout", reason: "fine", decidedAt: t0.toISOString() } });
    expect(await decideSuggestion(s, id, "declined", "abdout", null, t0)).toMatchObject({ ok: false, error: "not_waiting", status: 409 });
    expect(await decideSuggestion(s, "00000000-0000-4000-8000-000000000099", "declined", "abdout", null, t0)).toMatchObject({ ok: false, status: 404 });
  });
  it("delete: its author while it waits, the owner's Mac any time, nobody else", async () => {
    const s = mapStore();
    const a = (await addSuggestion(s, opener("mine"), "ali", VARIANTS, t0)) as { suggestion: { id: string } };
    expect(await deleteSuggestion(s, a.suggestion.id, profile(), "moed")).toMatchObject({ ok: false, status: 403 });
    expect(await deleteSuggestion(s, a.suggestion.id, profile(), "ali")).toEqual({ ok: true });
    const b = (await addSuggestion(s, opener("mine"), "ali", VARIANTS, t0)) as { suggestion: { id: string } };
    await decideSuggestion(s, b.suggestion.id, "declined", "abdout", null, t0);
    expect(await deleteSuggestion(s, b.suggestion.id, profile(), "ali")).toMatchObject({ ok: false, status: 403 });
    expect(await deleteSuggestion(s, b.suggestion.id, owner, "abdout")).toEqual({ ok: true });
    expect(await listSuggestions(s)).toEqual([]);
    expect(await deleteSuggestion(s, b.suggestion.id, owner, "abdout")).toMatchObject({ ok: false, status: 404 });
  });
  it("works on a store without mutate (get then set)", async () => {
    const data = new Map<string, unknown>();
    const plain: Store = { get: async (k) => data.get(k) ?? null, set: async (k, v) => void data.set(k, v) };
    expect((await addSuggestion(plain, opener("x"), "ali", VARIANTS, t0)).ok).toBe(true);
    expect(await listSuggestions(plain)).toHaveLength(1);
  });
});
