import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { refusePublic } from "../../../.claude/scripts/lib/public-guard.mjs";

// kun#548 / kun#512: every sales outreach lane has a ready first message, and departments/sales/lanes.json
// says what each lane is. Fails when a lane has no opener, a message breaks the rules, or the app's lanes differ.
const ROOT = path.resolve(__dirname, "../../..");
const SALES = path.join(ROOT, "departments/sales");
const read = (p: string) => JSON.parse(fs.readFileSync(p, "utf8"));
const doc = read(path.join(SALES, "lanes.json"));
type Lane = { brand: string; id: string; sender: string; list: { state: string }; openers: { path: string; repo?: string }; followUps: number[]; dailyCap: number; state: string; control?: Control; why: string; title: { en: string; ar: string } };
type Control = { kind: "loop"; brand: string; network: string } | { kind: "job"; key: string } | null;
const lanes: Lane[] = doc.lanes;

// The app's queue (machine sales-outreach-queue.ts), by brand: the lanes it lists.
const APP: Record<string, string[]> = {
  hogwarts: ["schools", "groups", "nurseries", "institutes", "universities", "ministries", "charities", "marketers", "partners", "sponsors", "funding", "press"],
  mkan: ["hosts", "brokers", "tenants", "hotels", "developers", "employers", "marketers", "partners", "sponsors", "funding", "press"],
  kun: ["studios", "developers", "teams", "universities", "marketers", "partners", "sponsors", "funding", "press"],
  databayt: ["businesses", "tenders", "contracts", "talent", "marketers", "partners", "sponsors", "funding", "press"],
};
const ALLOWED = new Set(["name", "link", "traction", "terms", "price", "currency", "minimum", "program", "ask", "need", "date", "role"]);
const STOP = [/"stop"/, /«إيقاف»/];
const STATES = ["active", "waiting-for-list", "waiting-for-person", "parked"];
const words = (lines: string[]) => lines.join(" ").split(/\s+/).filter(Boolean).length;
const links = (s: string) => (s.match(/\{link\}|https?:\/\/|www\.|\b[a-z0-9-]+\.(?:sd|org|com|net|io)\b/gi) ?? []).length;
const asks = (s: string) => (s.match(/[?؟]/g) ?? []).length;

const openerFiles = (l: Lane) => (l.openers.path.startsWith("departments/sales/openers/") ? [path.join(ROOT, l.openers.path)] : []);
const messageFiles = lanes.flatMap(openerFiles);

describe("lanes.json", () => {
  it("lists the same lanes as the app, per brand", () => {
    for (const [brand, ids] of Object.entries(APP)) {
      expect(lanes.filter((l) => l.brand === brand).map((l) => l.id).sort(), brand).toEqual([...ids].sort());
    }
    expect(new Set(lanes.map((l) => l.brand))).toEqual(new Set(Object.keys(APP)));
  });
  it("gives every lane its fields and one shared domain cap", () => {
    expect(doc.domainCap.coldPerDay).toBe(3);
    for (const l of lanes) {
      const k = `${l.brand}/${l.id}`;
      expect(["sales@databayt.org", "hi@databayt.org"], k).toContain(l.sender);
      expect(STATES, k).toContain(l.state);
      expect(["ready", "building", "none"], k).toContain(l.list.state);
      expect(l.followUps, k).toEqual([3, 10]);
      expect(Number.isInteger(l.dailyCap) && l.dailyCap >= 0, k).toBe(true);
      expect(l.title.en && l.title.ar && l.why, k).toBeTruthy();
    }
  });
  it("is truthful: only schools and Databayt businesses are active", () => {
    expect(lanes.filter((l) => l.state === "active").map((l) => `${l.brand}/${l.id}`)).toEqual(["hogwarts/schools", "databayt/businesses"]);
    for (const l of lanes.filter((x) => x.state !== "active")) {
      if (l.state === "waiting-for-list") expect(l.list.state, `${l.brand}/${l.id}`).not.toBe("ready");
    }
  });
  it("points every lane at an opener that exists", () => {
    for (const l of lanes) {
      const k = `${l.brand}/${l.id}`;
      expect(l.openers.path, k).toBeTruthy();
      if (l.openers.repo) continue; // lives in another repo
      if (l.openers.path.startsWith("jobs/")) continue; // private to the Mac (git-ignored): CI has no copy
      expect(fs.existsSync(path.join(ROOT, l.openers.path)), k).toBe(true);
    }
  });
});

describe("lane switches", () => {
  const control = (b: string, id: string) => lanes.find((l) => l.brand === b && l.id === id)?.control;
  const jobKeys = (): Set<string> => new Set((read(path.join(SALES, "settings.json")).jobs as { key: string }[]).map((j) => j.key));
  it("every lane says what its switch is: a loop, a job or null", () => {
    for (const l of lanes) {
      expect(l.control === null || typeof l.control === "object", `${l.brand}/${l.id}`).toBe(true);
      expect(l.control === undefined, `${l.brand}/${l.id}`).toBe(false);
    }
  });
  it("schools is the outreach loop's email switch", () => {
    expect(control("hogwarts", "schools")).toEqual({ kind: "loop", brand: "hogwarts", network: "email" });
    expect(lanes.filter((l) => l.control?.kind === "loop").map((l) => `${l.brand}/${l.id}`)).toEqual(["hogwarts/schools"]);
  });
  it("sponsors and funding lanes that wait for a person with a ready list run the funding job", () => {
    for (const l of lanes.filter((x) => ["sponsors", "funding"].includes(x.id))) {
      const ready = l.state === "waiting-for-person" && l.list.state === "ready";
      expect(l.control, `${l.brand}/${l.id}`).toEqual(ready ? { kind: "job", key: "sales-funding" } : null);
    }
  });
  it("the other switches are the jobs the issue names, and every job key is one the app may run", () => {
    expect(control("databayt", "businesses")).toEqual({ kind: "job", key: "sales-businesses" });
    expect(control("mkan", "hosts")).toEqual({ kind: "job", key: "sales-hosts" });
    expect(control("mkan", "brokers")).toEqual({ kind: "job", key: "hermes:mkan-price-ask" });
    expect(control("mkan", "tenants")).toEqual({ kind: "job", key: "hermes:mkan-demand-match" });
    const named = new Set(["hogwarts/schools", "hogwarts/sponsors", "hogwarts/funding", "databayt/sponsors", "databayt/funding", "databayt/businesses", "mkan/hosts", "mkan/brokers", "mkan/tenants"]);
    for (const l of lanes) if (!named.has(`${l.brand}/${l.id}`)) expect(l.control, `${l.brand}/${l.id}`).toBeNull();
    const keys = jobKeys();
    for (const l of lanes) if (l.control?.kind === "job") expect(keys.has(l.control.key), l.control.key).toBe(true);
  });
});

describe("settings.json tabs", () => {
  const tabs = read(path.join(SALES, "settings.json")).tabs as { id: string; source?: string; when?: { subs?: string[]; repos?: string[] } }[];
  type Tab = { id: string; source?: string; within?: string[]; when?: { subs?: string[]; repos?: string[] } };
  /** The app's row: the tabs that fit, minus those held by another one on screen. */
  const row = (sub: string, repo: string) => {
    const fit = (tabs as Tab[]).filter((t) => (!t.when?.subs || t.when.subs.includes(sub)) && (!t.when?.repos || t.when.repos.includes(repo)) && !(t.when as { blocks?: string } | undefined)?.blocks);
    return fit.filter((t) => !t.within?.some((h) => fit.some((x) => x.id === h))).map((t) => t.id);
  };
  it("Outreach is six tabs, in the order of the work, and no sub has more", () => {
    expect(row("outreach", "hogwarts")).toEqual(["wave", "out", "today", "funnel", "words", "jobs"]);
    for (const sub of ["outreach", "chat", "leads", "deals", "payments"]) for (const repo of ["hogwarts", "mkan", "kun"]) expect(row(sub, repo).length, `${sub}/${repo}`).toBeLessThanOrEqual(6);
  });
  it("Sending, New leads and Messages follow their subs, in all three repos", () => {
    expect(tabs.find((t) => t.id === "out")).toMatchObject({ source: "sales-out", when: { subs: ["outreach"], repos: ["hogwarts", "mkan", "kun"] } });
    expect(tabs.find((t) => t.id === "new")).toMatchObject({ source: "sales-new", when: { subs: ["outreach", "leads"], repos: ["hogwarts", "mkan", "kun"] } });
    expect(tabs.find((t) => t.id === "words")).toMatchObject({ source: "sales-words", when: { subs: ["outreach", "chat"], repos: ["hogwarts", "mkan", "kun"] } });
  });
  it("the Queue shows for every repo; Funnel, Line and Doors keep Hogwarts", () => {
    expect(tabs.find((t) => t.id === "wave")?.when?.repos).toEqual(["hogwarts", "mkan", "kun"]);
    for (const id of ["funnel", "line", "doors"]) expect(tabs.find((t) => t.id === id)?.when?.repos, id).toEqual(["hogwarts"]);
  });
  it("opens where it did: the Queue", () => {
    expect(read(path.join(SALES, "settings.json")).open).toBe("wave");
  });
});

describe("opener files", () => {
  it("has a file for each of the 32 lanes the issue names", () => {
    expect(messageFiles.length).toBeGreaterThanOrEqual(32);
    const onDisk = fs.readdirSync(path.join(SALES, "openers")).flatMap((b) => fs.readdirSync(path.join(SALES, "openers", b)).map((f) => `${b}/${f}`));
    expect(onDisk.length).toBe(32);
  });
  for (const file of messageFiles) {
    const o = read(file);
    const k = `${o.brand}/${o.lane}`;
    describe(k, () => {
      it("matches its path and its lane", () => {
        expect(file.endsWith(`openers/${o.brand}/${o.lane}.json`)).toBe(true);
        const lane = lanes.find((l) => l.brand === o.brand && l.id === o.lane);
        expect(lane?.sender).toBe(o.sender);
        expect(o.issue).toMatch(/^kun#\d+$/);
        expect(o.status).toBe("draft");
        expect(o.channel).toEqual(["email", "call"]);
        expect(o.audience && o.ask).toBeTruthy();
      });
      it("has three angles in English and Arabic", () => {
        for (const lang of ["en", "ar"]) {
          const angles = o.messages.filter((m: { lang: string }) => m.lang === lang).map((m: { angle: string }) => m.angle).sort();
          expect(angles, lang).toEqual(["offer", "proof", "question"]);
        }
        expect(o.messages).toHaveLength(6);
        for (const m of o.messages) expect(m.id).toBe(`${o.brand}-${o.lane}-${m.angle}-${m.lang}@1`);
      });
      it("has follow-ups on day 3 and day 10 in both languages", () => {
        const got = o.followUps.map((f: { day: number; lang: string }) => `${f.day}-${f.lang}`).sort();
        expect(got).toEqual(["10-ar", "10-en", "3-ar", "3-en"]);
      });
      it("keeps every message short, with one link, one ask and an easy stop", () => {
        for (const m of [...o.messages, ...o.followUps]) {
          const text = m.body.join("\n");
          expect(words(m.body), m.id).toBeLessThanOrEqual(90);
          expect(links(text), m.id).toBeLessThanOrEqual(1);
          // The question version opens with their day, then asks for one thing; a follow-up may simply offer.
          expect(asks(text), m.id).toBeLessThanOrEqual(m.angle === "question" ? 2 : 1);
          if (m.angle) expect(asks(text), m.id).toBeGreaterThanOrEqual(1);
          expect(STOP.some((r) => r.test(text)), m.id).toBe(true);
          expect(m.subject, m.id).toBeTruthy();
        }
      });
      it("uses only allowed placeholders, and lists what is missing in needs", () => {
        const used = new Set<string>();
        for (const m of [...o.messages, ...o.followUps]) for (const t of [m.subject, ...(m.body as string[])]) for (const p of t.matchAll(/\{(\w+)\}/g)) used.add(p[1]);
        for (const p of used) expect(ALLOWED.has(p), `${k} {${p}}`).toBe(true);
        for (const need of ["traction", "terms", "ask", "program"]) if (used.has(need)) expect(o.needs, `${k} needs ${need}`).toContain(need);
      });
      it("follows the message rules", () => {
        const all = JSON.stringify([...o.messages, ...o.followUps].map((m: { subject: string; body: string[] }) => [m.subject, m.body]));
        expect(/hogwarts|هوغورتس|هوجورتس/i.test(all)).toBe(false);
        expect(/commission|عمولة|عمولات/i.test(all)).toBe(false);
        expect(/—|–|revolutionary|hope this finds/i.test(all)).toBe(false);
        expect(/whatsapp|واتساب/i.test(all)).toBe(false);
        if (o.lane === "marketers") expect(all).toMatch(/\{terms\}/);
      });
      it("passes the public guard: no phone, no personal email, no secret", () => {
        expect(refusePublic({ title: k, body: fs.readFileSync(file, "utf8") })).toBeNull();
      });
    });
  }
  it("says something of its own in each lane: no two lanes share an opening line", () => {
    const seen = new Map<string, string>();
    for (const l of doc.lanes) {
      const f = path.join(SALES, "openers", l.brand, l.id + ".json");
      if (!fs.existsSync(f)) continue;
      for (const m of JSON.parse(fs.readFileSync(f, "utf8")).messages.filter((x: { angle: string }) => x.angle === "question")) {
        const first = m.body[2];
        expect(seen.get(first), m.id).toBeUndefined();
        seen.set(first, m.id);
      }
    }
  });
});

describe("lanes.json public guard", () => {
  it("passes", () => expect(refusePublic({ title: "lanes", body: fs.readFileSync(path.join(SALES, "lanes.json"), "utf8") })).toBeNull());
});
