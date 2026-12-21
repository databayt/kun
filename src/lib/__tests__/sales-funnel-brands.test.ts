import { describe, expect, it } from "vitest";
import databayt from "../../../departments/sales/funnel/databayt/v1.json";
import kun from "../../../departments/sales/funnel/kun/v1.json";
import mkan from "../../../departments/sales/funnel/mkan/v1.json";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Msg = { ar: string[]; en: string[] };
function messages(node: any, out: Msg[] = []): Msg[] {
  if (Array.isArray(node)) node.forEach((n) => messages(n, out));
  else if (node && typeof node === "object") {
    if (Array.isArray(node.ar)) out.push(node);
    Object.values(node).forEach((n) => messages(n, out));
  }
  return out;
}
const text = (l: string[]) => l.join("\n");
const holders = (s: string) => [...new Set(s.match(/\{\w+\}/g) ?? [])].sort();

describe.each([mkan, kun, databayt] as any[])("$brand funnel v1", (f) => {
  const ids = f.stages.map((s: any) => s.id);

  it("starts with an opener that is never a cold WhatsApp message", () => {
    expect(f.version).toBe(1);
    expect(ids[0]).toBe("opener");
    expect(new Set(ids).size).toBe(ids.length);
    for (const s of f.stages.filter((x: any) => x.id.endsWith("opener"))) expect(s.channels).toEqual(["email", "reply-to-inbound"]);
    expect(f.rules.join("\n")).toMatch(/Never send a cold first message on WhatsApp/);
  });

  it("says everything in both languages with the same known placeholders", () => {
    const known = Object.keys(f.placeholders).map((k) => `{${k}}`);
    const all = messages(f);
    expect(all.length).toBeGreaterThan(20);
    for (const t of all) {
      expect(text(t.en).trim() && text(t.ar).trim()).toBeTruthy();
      expect(holders(text(t.en)), text(t.en)).toEqual(holders(text(t.ar)));
      for (const h of holders(text(t.en))) expect(known).toContain(h);
      expect((text(t.en).match(/\?/g) ?? []).length, text(t.en)).toBeLessThanOrEqual(1);
      expect((text(t.ar).match(/؟/g) ?? []).length, text(t.ar)).toBeLessThanOrEqual(1);
    }
  });

  it("points every branch and every silence at a stage or a reserved end, and can reach every stage", () => {
    const ends = new Set([...ids, ...f.targets]);
    const reached = new Set<string>(["opener", "broker_opener"]);
    for (const s of f.stages) {
      for (const b of s.branches) {
        expect(ends.has(b.to), `${s.id} -> ${b.to}`).toBe(true);
        if (b.to !== s.id) reached.add(b.to);
      }
      expect(ends.has(s.silence.then), s.id).toBe(true);
      expect(s.silence.steps.length, s.id).toBeGreaterThan(0);
      for (const st of s.silence.steps) expect(st.afterDays).toBeGreaterThan(0);
      expect(s.exit, s.id).toBeTruthy();
    }
    for (const id of ids) expect(reached.has(id), `nothing leads to ${id}`).toBe(true);
    for (const end of ["stop", "wrongNumber", "handoff", "won"]) expect(reached.has(end), end).toBe(true);
  });

  it("types no money and no contact data, and leaves money to a person", () => {
    for (const t of messages(f)) expect(text(t.en) + text(t.ar)).not.toMatch(/\$\s?\d|\b(USD|SAR|RWF)\b|ريال|دولار/);
    const raw = JSON.stringify(f);
    expect(raw).not.toMatch(/[\w.+-]+@[\w-]+\.[a-z]{2,}/i);
    expect(raw).not.toMatch(/\+?\d[\d ]{8,}\d/);
    expect(raw).not.toContain("\u2014");
    const keys = f.handoffReasons.map((r: any) => r.key);
    for (const k of ["contract", "payment", "anger", "human", f.brand === "mkan" ? "commission" : "price"]) expect(keys).toContain(k);
  });
});

it("mkan keeps the broker care rules", () => {
  expect(mkan.caps.brokerPerDay).toBe(2);
  expect(mkan.rules.join("\n")).toMatch(/Stop is permanent/);
  expect(mkan.rules.join("\n")).toMatch(/At most 2 messages a day to one broker/);
  const first = mkan.stages.find((s) => s.id === "broker_opener")!;
  expect(text(first.en)).toContain("{need}");
  for (const [track, ids] of Object.entries(mkan.tracks)) for (const id of ids) expect(mkan.stages.find((s) => s.id === id)?.track, id).toBe(track);
});
