import { describe, expect, it } from "vitest";
import funnel from "../../../departments/sales/funnel/hogwarts/v2.json";
import v1 from "../../../departments/sales/funnel/hogwarts/v1.json";
import markets from "../../../content/media/markets.json";

const STAGES = [
  "opener",
  "reply",
  "qualify",
  "value_demo",
  "price",
  "objection",
  "close",
  "payments",
];
const IDS = new Set(STAGES);
const TARGETS = new Set([...STAGES, ...funnel.targets]);

type Template = { ar?: unknown; en?: unknown };

function templates(node: unknown, out: Template[] = []): Template[] {
  if (Array.isArray(node)) node.forEach((n) => templates(n, out));
  else if (node && typeof node === "object") {
    if (Array.isArray((node as Template).ar)) out.push(node as Template);
    Object.values(node).forEach((n) => templates(n, out));
  }
  return out;
}
const text = (lines: unknown) => (lines as string[]).join("\n");
const holders = (s: string) =>
  [...new Set(s.match(/\{[a-z_]+\}/g) ?? [])].sort();

describe("hogwarts funnel v2", () => {
  it("is version 2 and leaves v1 alone", () => {
    expect(funnel.version).toBe(2);
    expect(v1.version).toBe(1);
  });

  it("has the eight stages in order, in English and Arabic", () => {
    expect(funnel.stages.map((s) => s.id)).toEqual(STAGES);
    for (const s of funnel.stages) {
      expect(text(s.ar).trim() && text(s.en).trim(), s.id).toBeTruthy();
      expect(["agent", "person"], s.id).toContain(s.owner);
      expect(s.exit, s.id).toBeTruthy();
    }
  });

  it("mirrors every template in both languages with the same known placeholders", () => {
    const all = templates(funnel);
    expect(all.length).toBeGreaterThan(40);
    const known = Object.keys(funnel.placeholders).map((k) => `{${k}}`);
    for (const t of all) {
      expect(Array.isArray(t.en), text(t.ar)).toBe(true);
      expect(holders(text(t.en)), text(t.ar)).toEqual(holders(text(t.ar)));
      for (const h of holders(text(t.ar))) expect(known).toContain(h);
    }
  });

  it("points every branch at a stage or a reserved end", () => {
    const seen: string[] = [];
    for (const s of funnel.stages) {
      const found = [
        ...((s as any).branches ?? []),
        ...((s as any).objections ?? []),
      ];
      expect(found.length, s.id).toBeGreaterThan(0);
      for (const b of found) {
        seen.push(b.to);
        expect(TARGETS.has(b.to), `${s.id} -> ${b.to}`).toBe(true);
        if (b.repeat) expect(TARGETS.has(b.repeat), b.repeat).toBe(true);
      }
      const sil = (s as any).silence;
      expect(TARGETS.has(sil.then), `${s.id} silence`).toBe(true);
    }
    for (const t of ["handoff", "stop", "wrongNumber", "dormant", "won"])
      expect(seen, t).toContain(t);
    for (const id of STAGES.slice(1)) expect(seen, id).toContain(id);
  });

  it("has a silence branch with days after every stage", () => {
    for (const s of funnel.stages) {
      const steps = (s as any).silence.steps as {
        afterDays: number;
        owner: string;
        ar: string[];
        en: string[];
      }[];
      expect(steps.length, s.id).toBeGreaterThan(0);
      for (const st of steps) {
        expect(st.afterDays, s.id).toBeGreaterThan(0);
        expect(["agent", "person"]).toContain(st.owner);
        expect(text(st.ar).trim() && text(st.en).trim(), s.id).toBeTruthy();
      }
    }
  });

  it("has the six objections and the demo booking branch", () => {
    const keys = (funnel.stages[5] as any).objections.map((o: any) => o.key);
    for (const k of [
      "price",
      "otherSystem",
      "weakInternet",
      "dataSafety",
      "notNow",
      "askSomeoneElse",
    ])
      expect(keys).toContain(k);
    const demo = (funnel.stages[3] as any).branches.find(
      (b: any) => b.key === "demoBooking",
    );
    expect(demo.to).toBe("handoff");
  });

  it("takes its prices from markets.json and the 250-student minimum", () => {
    const table = markets as unknown as Record<string, any>;
    const ids = Object.keys(table).filter(
      (k) => typeof table[k]?.price === "number",
    );
    expect(Object.keys(funnel.price.markets).sort()).toEqual(ids.sort());
    for (const [id, m] of Object.entries(funnel.price.markets)) {
      expect(m.perStudentYear, id).toBe(table[id].price);
      expect(m.currency.en, id).toBe(table[id].currency);
      expect(m.name, id).toEqual(table[id].name);
      expect(m.minimumYear, id).toBeCloseTo(
        m.perStudentYear * funnel.price.studentsCovered,
      );
    }
    expect(funnel.price.markets.sd.currency.en).toBe("USD");
    expect(funnel.price.instalments * funnel.price.instalmentShare).toBe(1);
  });

  it("types no price into a message and carries no contact data", () => {
    for (const t of templates(funnel)) {
      expect(text(t.ar) + text(t.en)).not.toMatch(
        /\b(24|6\.4|6,?000|1,?600)\b/,
      );
    }
    const raw = JSON.stringify(funnel);
    expect(raw).not.toMatch(/[\w.+-]+@[\w-]+\.[a-z]{2,}/i);
    expect(raw).not.toMatch(/\+?\d[\d ]{8,}\d/);
    expect(raw).not.toContain("\u2014");
  });

  it("sends no cold WhatsApp first message and hands the hard cases to a person", () => {
    expect(funnel.rules.join("\n")).toMatch(/Never send a cold first message on WhatsApp/);
    expect((funnel.stages[0] as any).channels).toEqual([
      "email",
      "reply-to-inbound",
    ]);
    const keys = funnel.handoffReasons.map((r) => r.key);
    for (const k of ["discount", "contract", "payment", "anger"])
      expect(keys).toContain(k);
  });
});
