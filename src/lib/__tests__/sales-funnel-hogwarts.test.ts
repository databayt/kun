import { describe, expect, it } from "vitest";
import funnel from "../../../departments/sales/funnel/hogwarts/v1.json";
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

type Template = { ar?: unknown; en?: unknown };

// Every object that carries an `ar` list of lines is a message template.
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

describe("hogwarts funnel v1", () => {
  it("covers the eight stages in order, each with goal, templates, owner and exit", () => {
    expect(funnel.stages.map((s) => s.id)).toEqual(STAGES);
    for (const s of funnel.stages) {
      expect(s.goal.ar && s.goal.en, s.id).toBeTruthy();
      expect(text(s.ar).trim() && text(s.en).trim(), s.id).toBeTruthy();
      expect(["agent", "person"], s.id).toContain(s.owner);
      expect(s.exit, s.id).toBeTruthy();
      expect(s.handoff.length, s.id).toBeGreaterThan(0);
    }
  });

  it("mirrors every template in both languages with the same known placeholders", () => {
    const all = templates(funnel);
    expect(all.length).toBeGreaterThan(20);
    const known = Object.keys(funnel.placeholders).map((k) => `{${k}}`);
    for (const t of all) {
      expect(Array.isArray(t.en), text(t.ar)).toBe(true);
      expect(holders(text(t.en)), text(t.ar)).toEqual(holders(text(t.ar)));
      for (const h of holders(text(t.ar))) expect(known).toContain(h);
    }
  });

  it("takes its prices from markets.json and the 250-student minimum", () => {
    const table = markets as unknown as Record<string, { price?: number }>;
    const ids = Object.keys(table).filter(
      (k) => typeof table[k]?.price === "number",
    );
    expect(Object.keys(funnel.price.markets).sort()).toEqual(ids.sort());
    for (const [id, m] of Object.entries(funnel.price.markets)) {
      expect(m.perStudentYear, id).toBe(table[id].price);
      expect(m.minimumYear, id).toBeCloseTo(
        m.perStudentYear * funnel.price.studentsCovered,
      );
    }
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
  });

  it("leaves the later touches to a person", () => {
    const touches = funnel.stages[0].followUps!;
    expect(touches.map((t) => [t.touch, t.owner])).toEqual([
      [2, "agent"],
      [3, "person"],
      [4, "person"],
    ]);
  });
});
