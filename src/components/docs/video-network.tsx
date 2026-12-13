"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Info, UserRound } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import raw from "./video-network.data.json";

// ---------------------------------------------------------------- data types

type Tx = { en: string; ar: string };
type Tool = {
  id: string;
  label: string;
  kind: string;
  skill: string | null;
  order: number | null;
  lane: string | null;
  paid: boolean;
  price: string | null;
  state: "free" | "paid" | "off";
  why?: string;
};
type Stage = {
  key: string;
  n: number;
  group: string;
  label: Tx;
  gate: string | null;
  tool: string;
  lane: string;
  ask: string;
  pieces: Record<string, string[]> | null;
  knowledge: boolean;
};
type Lane = {
  id: string;
  label: Tx;
  purpose: string;
  hint: Tx;
  defaults: Record<string, string>;
  gates: string[];
  skip: string[];
};
type Brand = { id: string; label: Tx; ready: boolean; lanes: string[] };
type Step = {
  stage: string;
  skipped: boolean;
  tool: string | null;
  rungs: string[];
  gate: string | null;
};
type Data = {
  company: {
    id: string;
    label: Tx;
    models: { id: string; label: Tx }[];
    knowledge: { id: string; label: Tx; path: string }[];
  };
  purposes: { id: string; en: string; ar: string; hint: Tx }[];
  repos: { id: string; brand: string }[];
  brands: Brand[];
  lanes: Lane[];
  stages: Stage[];
  tools: Tool[];
  routes: Record<string, Step[]>;
  edges: { from: string; to: string; kind: string }[];
};

const data = raw as unknown as Data;
const toolById = Object.fromEntries(data.tools.map((t) => [t.id, t]));
const stageByKey = Object.fromEntries(data.stages.map((s) => [s.key, s]));
const laneById = Object.fromEntries(data.lanes.map((l) => [l.id, l]));
const brandById = Object.fromEntries(data.brands.map((b) => [b.id, b]));

// Tools in the order the film meets them; the off-line ones last.
const toolOrder = (() => {
  const seen: string[] = [];
  const add = (id: string) => {
    if (toolById[id] && !seen.includes(id)) seen.push(id);
  };
  for (const s of data.stages) {
    add(s.tool);
    for (const group of Object.values(s.pieces ?? {})) group.forEach(add);
  }
  for (const t of data.tools) add(t.id);
  return seen.sort(
    (a, b) =>
      Number(toolById[a].state === "off") - Number(toolById[b].state === "off"),
  );
})();

// ------------------------------------------------------------------- lights

// The only raw colours in this file: the four lights, defined once.
const LIGHT = {
  free: "#34d399",
  paid: "#f59e0b",
  off: "#52525b",
  gate: "#a78bfa",
} as const;

// -------------------------------------------------------------- UI dictionary

const UI = {
  en: {
    company: "Company",
    repo: "Repo",
    brand: "Brand",
    lane: "Lane",
    stage: "Stage",
    tool: "Tool",
    models: "Business models",
    knowledge: "Knowledge",
    filterRepo: "1 · Repo",
    filterBrand: "2 · Brand",
    play: "Play",
    stop: "Stop",
    skipped: "skipped",
    sign: "a person signs here",
    draft: "brand kit draft",
    legend: "Lights",
    free: "free tool",
    paid: "paid: used only if set up on this machine",
    off: "off the line",
    gate: "human gate",
    road: "lit road: this film's route",
    note: "Static lights on the website. The Kun app shows the same map with live light: which stage is running now and which tools are ready on that machine.",
    select: "Show this route",
    selected: "Selected",
    info: "Details",
    companyLine:
      "The company that owns the repos, the brands and the whole production line.",
    modelLine: "One of the company's business models.",
    knowledgeLine: "A company knowledge source.",
    repoLine: "A code repo; its product has one brand on the line.",
    brandLine:
      "The brand a film is made for. Its lanes are the film types it can make.",
    path: "Path",
    brandOf: "Brand",
    lanes: "Lanes",
    purpose: "Purpose",
    defaults: "Defaults",
    gates: "Gates",
    skips: "Skipped stages",
    none: "none",
    length: "Length",
    ratio: "Ratio",
    platform: "Platform",
    tool_: "Tool on this route",
    workLane: "Work lane",
    asks: "Asks",
    gateName: "Gate",
    rungs: "Rungs (cheapest free first)",
    readsKnowledge: "Reads company knowledge",
    yes: "yes",
    kind: "Kind",
    skill: "Skill",
    price: "Price",
    state: "Light",
    stateFree: "Free: the cheapest free rung wins.",
    statePaid: "Paid: used only if set up on this machine.",
    stateOff: "Off the line.",
    close: "Close",
    toolLabel: "Chosen",
    gateNames: {
      script: "script",
      look: "look",
      version: "version",
      publish: "publish",
    } as Record<string, string>,
    kinds: {
      script: "script",
      agent: "agent",
      skill: "skill",
      mcp: "MCP",
      seat: "chat seat",
      person: "person",
      off: "off the line",
    } as Record<string, string>,
  },
  ar: {
    company: "الشركة",
    repo: "المستودع",
    brand: "العلامة",
    lane: "المسار",
    stage: "المرحلة",
    tool: "الأداة",
    models: "نماذج العمل",
    knowledge: "المعرفة",
    filterRepo: "١ · المستودع",
    filterBrand: "٢ · العلامة",
    play: "تشغيل",
    stop: "إيقاف",
    skipped: "متجاوزة",
    sign: "هنا يوقّع شخص",
    draft: "هوية العلامة مسودة",
    legend: "الإشارات",
    free: "أداة مجانية",
    paid: "مدفوعة: لا تُستخدم إلا إذا جُهّزت على هذا الجهاز",
    off: "خارج الخط",
    gate: "بوابة بشرية",
    road: "الطريق المضاء: مسار هذا الفيلم",
    note: "الإشارات هنا ثابتة في الموقع. يعرض تطبيق كُن الخريطة نفسها بضوء حي: أي مرحلة تعمل الآن وأي أدوات جاهزة على ذلك الجهاز.",
    select: "اعرض هذا المسار",
    selected: "محدد",
    info: "التفاصيل",
    companyLine:
      "الشركة التي تملك المستودعات والعلامات وخط الإنتاج كله.",
    modelLine: "أحد نماذج العمل في الشركة.",
    knowledgeLine: "مصدر من مصادر معرفة الشركة.",
    repoLine: "مستودع كود، ولمنتجه علامة واحدة على الخط.",
    brandLine:
      "العلامة التي يُصنع لها الفيلم. مساراتها هي أنواع الأفلام التي تستطيع صنعها.",
    path: "المسار في الملفات",
    brandOf: "العلامة",
    lanes: "المسارات",
    purpose: "الغرض",
    defaults: "الافتراضيات",
    gates: "البوابات",
    skips: "المراحل المتجاوزة",
    none: "لا شيء",
    length: "المدة",
    ratio: "النسبة",
    platform: "المنصة",
    tool_: "الأداة في هذا المسار",
    workLane: "مسار العمل",
    asks: "يُطلب عبر",
    gateName: "البوابة",
    rungs: "الدرجات (الأرخص المجانية أولا)",
    readsKnowledge: "يقرأ معرفة الشركة",
    yes: "نعم",
    kind: "النوع",
    skill: "المهارة",
    price: "السعر",
    state: "الإشارة",
    stateFree: "مجانية: تفوز أرخص درجة مجانية.",
    statePaid: "مدفوعة: لا تُستخدم إلا إذا جُهّزت على هذا الجهاز.",
    stateOff: "خارج الخط.",
    close: "إغلاق",
    toolLabel: "المختارة",
    gateNames: {
      script: "النص",
      look: "الشكل",
      version: "النسخة",
      publish: "النشر",
    } as Record<string, string>,
    kinds: {
      script: "سكربت",
      agent: "وكيل",
      skill: "مهارة",
      mcp: "MCP",
      seat: "مقعد دردشة",
      person: "شخص",
      off: "خارج الخط",
    } as Record<string, string>,
  },
};
type Dict = typeof UI.en;

// ------------------------------------------------------------------- helpers

type Sel = { kind: string; id: string };
type Box = { l: number; r: number; t: number; b: number; cx: number; cy: number };

const nodeBase =
  "relative z-10 flex w-full items-center gap-2 rounded-md border bg-card px-2 py-1.5 text-start text-xs leading-tight transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none";

function glow(color: string) {
  return { boxShadow: `0 0 10px 1px ${color}66` };
}

function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const q = window.matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setReduced(q.matches);
    on();
    q.addEventListener("change", on);
    return () => q.removeEventListener("change", on);
  }, []);
  return reduced;
}

function Dot({ color, lit }: { color: string; lit?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className="size-2 shrink-0 rounded-full"
      style={{ background: color, ...(lit ? glow(color) : null) }}
    />
  );
}

// -------------------------------------------------------------------- component

export function VideoNetwork({ lang = "en" }: { lang?: "en" | "ar" }) {
  const t = UI[lang];
  const rtl = lang === "ar";
  const reduced = useReducedMotion();
  const tx = (o: Tx) => o[lang];

  const brandsOf = useCallback(
    (repoId: string) =>
      data.edges
        .filter((e) => e.from === `repo:${repoId}` && e.to.startsWith("brand:"))
        .map((e) => brandById[e.to.slice(6)])
        .filter(Boolean),
    [],
  );

  const [repoId, setRepoId] = useState(data.repos[0].id);
  const [brandId, setBrandId] = useState(
    brandsOf(data.repos[0].id)[0]?.id ?? data.brands[0].id,
  );
  const [laneId, setLaneId] = useState(
    (brandById[brandId] ?? data.brands[0]).lanes[0],
  );
  const [open, setOpen] = useState<Sel | null>(null);
  const [wide, setWide] = useState(false);
  // Wide map: keep the start edge on the prose column and reach toward the window's end edge
  // (never under the sidebar). Measured from an in-flow anchor so the card's own width never feeds back.
  const anchorRef = useRef<HTMLDivElement>(null);
  const [span, setSpan] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!wide) return setSpan(null);
    const fit = () => {
      const r = anchorRef.current?.getBoundingClientRect();
      if (!r) return;
      // The page's right column (the TOC, data-docs-aside) is a wall too when it is shown.
      const a = document.querySelector('[data-docs-aside="toc"]')?.getBoundingClientRect();
      const shown = a && a.width > 0;
      const room = rtl ? r.right - (shown ? a.right : 0) : (shown ? a.left : window.innerWidth) - r.left;
      setSpan(Math.max(r.width, Math.min(1200, room - 24)));
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [wide, rtl]);
  const [boxes, setBoxes] = useState<Record<string, Box>>({});
  const [playing, setPlaying] = useState(false);
  const [step, setStep] = useState(-1);

  const innerRef = useRef<HTMLDivElement>(null);
  const refs = useRef<Record<string, HTMLElement | null>>({});
  const reg = (key: string) => (el: HTMLElement | null) => {
    if (el) refs.current[key] = el;
    else delete refs.current[key];
  };

  const brands = brandsOf(repoId);
  const brand = brandById[brandId];
  const lane = laneById[laneId];
  const route = useMemo(
    () => data.routes[`${brandId}/${laneId}`] ?? [],
    [brandId, laneId],
  );
  const routeByStage = useMemo(
    () => Object.fromEntries(route.map((r) => [r.stage, r])),
    [route],
  );

  const stopPlay = () => {
    setPlaying(false);
    setStep(-1);
  };
  const pickRepo = (id: string) => {
    const b = brandsOf(id)[0];
    setRepoId(id);
    if (b) {
      setBrandId(b.id);
      setLaneId(b.lanes[0]);
    }
    stopPlay();
  };
  const pickBrand = (id: string) => {
    setBrandId(id);
    setLaneId(brandById[id].lanes[0]);
    stopPlay();
  };
  const pickLane = (id: string) => {
    setLaneId(id);
    stopPlay();
  };

  // columns on a desktop viewport (lg and up), stacked rows below; never decided by the prose width
  useEffect(() => {
    const q = window.matchMedia("(min-width: 1024px)");
    const on = () => setWide(q.matches);
    on();
    q.addEventListener("change", on);
    return () => q.removeEventListener("change", on);
  }, []);

  const measure = useCallback(() => {
    const root = innerRef.current;
    if (!root) return;
    const rr = root.getBoundingClientRect();
    const m: Record<string, Box> = {};
    for (const [k, el] of Object.entries(refs.current)) {
      if (!el) continue;
      const r = el.getBoundingClientRect();
      m[k] = {
        l: r.left - rr.left,
        r: r.right - rr.left,
        t: r.top - rr.top,
        b: r.bottom - rr.top,
        cx: (r.left + r.right) / 2 - rr.left,
        cy: (r.top + r.bottom) / 2 - rr.top,
      };
    }
    setBoxes(m);
  }, []);

  useLayoutEffect(() => {
    measure();
  }, [measure, repoId, brandId, laneId, wide, lang]);

  useEffect(() => {
    const el = innerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure]);

  // ---- roads
  type Edge = { a: string; b: string; lit: boolean; v?: boolean };
  const edges = useMemo(() => {
    const out: Edge[] = [];
    for (const r of data.repos)
      out.push({ a: "company", b: `repo:${r.id}`, lit: r.id === repoId });
    for (const b of brands)
      out.push({ a: `repo:${repoId}`, b: `brand:${b.id}`, lit: b.id === brandId });
    for (const l of brand?.lanes ?? [])
      out.push({ a: `brand:${brandId}`, b: `lane:${l}`, lit: l === laneId });
    const live = route.filter((r) => !r.skipped);
    if (live[0]) out.push({ a: `lane:${laneId}`, b: `stage:${live[0].stage}`, lit: true });
    data.stages.forEach((s, i) => {
      const nx = data.stages[i + 1];
      if (!nx) return;
      out.push({
        a: `stage:${s.key}`,
        b: `stage:${nx.key}`,
        lit: !routeByStage[s.key]?.skipped && !routeByStage[nx.key]?.skipped,
        v: true,
      });
    });
    // brain scan: every rung of every stage is a dim road; the chosen tool's road lights up
    for (const s of data.stages) {
      const rungs = new Set([s.tool, ...Object.values(s.pieces ?? {}).flat()]);
      for (const id of rungs)
        if (toolById[id])
          out.push({ a: `stage:${s.key}`, b: `tool:${id}`, lit: false });
    }
    for (const r of live)
      if (r.tool && toolById[r.tool])
        out.push({ a: `stage:${r.stage}`, b: `tool:${r.tool}`, lit: true });
    return out;
  }, [repoId, brandId, laneId, brands, brand, route, routeByStage]);

  const edgeD = useRef<Record<string, string>>({});
  const paths = useMemo(() => {
    const res: { d: string; lit: boolean }[] = [];
    const map: Record<string, string> = {};
    const seen = new Map<string, number>();
    for (const e of edges) {
      const A = boxes[e.a];
      const B = boxes[e.b];
      if (!A || !B) continue;
      let d: string;
      if (e.v) {
        d = `M${A.cx} ${A.b} L${B.cx} ${B.t}`;
      } else {
        const x1 = rtl ? A.l : A.r;
        const x2 = rtl ? B.r : B.l;
        const dx = (x2 - x1) / 2;
        d = `M${x1} ${A.cy} C${x1 + dx} ${A.cy} ${x2 - dx} ${B.cy} ${x2} ${B.cy}`;
      }
      map[`${e.a}|${e.b}`] = d;
      const at = seen.get(`${e.a}|${e.b}`);
      if (at !== undefined) {
        if (e.lit) res[at].lit = true;
        continue;
      }
      seen.set(`${e.a}|${e.b}`, res.length);
      res.push({ d, lit: e.lit });
    }
    edgeD.current = map;
    // roads are drawn in the columns layout only; the stacked phone layout has none
    return wide ? res.sort((x, y) => Number(x.lit) - Number(y.lit)) : [];
  }, [edges, boxes, wide, rtl]);

  // ---- the bus
  const waypoints = useMemo(() => {
    const w = [`repo:${repoId}`, `brand:${brandId}`, `lane:${laneId}`];
    for (const r of route) {
      if (r.skipped) continue;
      w.push(`stage:${r.stage}`);
      if (wide && r.tool && toolById[r.tool]) w.push(`tool:${r.tool}`);
    }
    return w;
  }, [repoId, brandId, laneId, route, wide]);

  const live = useRef({ boxes, waypoints, routeByStage });
  live.current = { boxes, waypoints, routeByStage };
  const busRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!playing) return;
    let cancelled = false;
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const place = (x: number, y: number) => {
      if (busRef.current)
        busRef.current.style.transform = `translate(${x - 8}px, ${y - 8}px)`;
    };
    // drive the dot along the drawn road (or a straight line when no road joins the two)
    const drive = (ak: string, bk: string, ms: number) =>
      new Promise<void>((done) => {
        const { boxes: bx } = live.current;
        const A = bx[ak];
        const B = bx[bk];
        if (!A || !B) return done();
        const fwd = edgeD.current[`${ak}|${bk}`];
        const back = edgeD.current[`${bk}|${ak}`];
        const d = fwd ?? back;
        const path = d
          ? document.createElementNS("http://www.w3.org/2000/svg", "path")
          : null;
        path?.setAttribute("d", d!);
        const len = path?.getTotalLength() ?? 0;
        const t0 = performance.now();
        const tick = (now: number) => {
          if (cancelled) return done();
          const p = Math.min(1, (now - t0) / ms);
          const e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
          if (path) {
            const pt = path.getPointAtLength((fwd ? e : 1 - e) * len);
            place(pt.x, pt.y);
          } else place(A.cx + (B.cx - A.cx) * e, A.cy + (B.cy - A.cy) * e);
          if (p < 1) requestAnimationFrame(tick);
          else done();
        };
        requestAnimationFrame(tick);
      });
    (async () => {
      const w = live.current.waypoints;
      const first = live.current.boxes[w[0]];
      if (first) place(first.cx, first.cy);
      for (let i = 0; i < w.length && !cancelled; i++) {
        setStep(i);
        refs.current[w[i]]?.scrollIntoView({ block: "nearest", behavior: "smooth" });
        if (i > 0) await drive(w[i - 1], w[i], w[i].startsWith("tool:") || w[i - 1].startsWith("tool:") ? 400 : 600);
        const sk = w[i].startsWith("stage:") ? w[i].slice(6) : null;
        await sleep(sk && live.current.routeByStage[sk]?.gate ? 1400 : 250);
      }
      if (!cancelled) {
        setPlaying(false);
        setStep(-1);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [playing]);

  const activeKey = playing && step >= 0 ? waypoints[step] : null;
  const activeStage = activeKey?.startsWith("stage:")
    ? stageByKey[activeKey.slice(6)]
    : null;
  const activeGate = activeStage ? routeByStage[activeStage.key]?.gate : null;

  // ---- open-dialog support
  const openStage = open?.kind === "stage" ? stageByKey[open.id] : null;
  const openRungs = new Set(
    openStage ? Object.values(openStage.pieces ?? {}).flat() : [],
  );
  if (openStage) openRungs.add(openStage.tool);

  // ---------------------------------------------------------------- nodes
  const chip = (id: string, label: string, kind: string) => (
    <button
      key={id}
      type="button"
      onClick={() => setOpen({ kind, id })}
      className="bg-muted hover:bg-accent focus-visible:ring-ring rounded-full border px-2 py-0.5 text-[11px] focus-visible:ring-2 focus-visible:outline-none"
    >
      {label}
    </button>
  );

  const companyCol = (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        ref={reg("company")}
        onClick={() => setOpen({ kind: "company", id: data.company.id })}
        className={`${nodeBase} border-primary font-medium`}
      >
        {tx(data.company.label)}
      </button>
      <div className="text-muted-foreground text-[10px] uppercase">{t.models}</div>
      <div className="flex flex-wrap gap-1">
        {data.company.models.map((m) => chip(m.id, tx(m.label), "model"))}
      </div>
      <div className="text-muted-foreground text-[10px] uppercase">{t.knowledge}</div>
      <div className="flex flex-wrap gap-1">
        {data.company.knowledge.map((k) => chip(k.id, tx(k.label), "knowledge"))}
      </div>
    </div>
  );

  const repoCol = (
    <div className="flex flex-col gap-2">
      {data.repos.map((r) => (
        <button
          key={r.id}
          type="button"
          ref={reg(`repo:${r.id}`)}
          onClick={() => setOpen({ kind: "repo", id: r.id })}
          className={`${nodeBase} ${r.id === repoId ? "border-primary font-medium" : "opacity-70"}`}
          style={r.id === repoId ? glow(LIGHT.free) : undefined}
        >
          {r.id}
        </button>
      ))}
    </div>
  );

  const brandCol = (
    <div className="flex flex-col gap-2">
      {brands.map((b) => (
        <button
          key={b.id}
          type="button"
          ref={reg(`brand:${b.id}`)}
          onClick={() => setOpen({ kind: "brand", id: b.id })}
          className={`${nodeBase} flex-wrap ${b.id === brandId ? "border-primary font-medium" : "opacity-70"}`}
          style={b.id === brandId ? glow(LIGHT.free) : undefined}
        >
          {tx(b.label)}
          {!b.ready ? (
            <Badge variant="outline" className="text-[10px]">
              {t.draft}
            </Badge>
          ) : null}
        </button>
      ))}
    </div>
  );

  const laneCol = (
    <div className="flex flex-col gap-2">
      {data.purposes.map((p) => {
        const ls = (brand?.lanes ?? [])
          .map((id) => laneById[id])
          .filter((l) => l && l.purpose === p.id);
        if (!ls.length) return null;
        return (
          <div key={p.id} className="flex flex-col gap-1.5">
            <div
              className="text-muted-foreground text-[10px] uppercase"
              title={tx(p.hint)}
            >
              {p[lang]}
            </div>
            {ls.map((l) => {
              const on = l.id === laneId;
              return (
                <div key={l.id} className="relative z-10 flex gap-1">
                  <button
                    type="button"
                    ref={reg(`lane:${l.id}`)}
                    aria-pressed={on}
                    onClick={() => pickLane(l.id)}
                    className={`${nodeBase} ${on ? "border-primary font-medium" : "opacity-80"}`}
                    style={on ? glow(LIGHT.free) : undefined}
                  >
                    {tx(l.label)}
                  </button>
                  <button
                    type="button"
                    aria-label={`${t.info}: ${tx(l.label)}`}
                    onClick={() => setOpen({ kind: "lane", id: l.id })}
                    className="text-muted-foreground hover:bg-accent focus-visible:ring-ring flex shrink-0 items-center rounded-md border px-1.5 focus-visible:ring-2 focus-visible:outline-none"
                  >
                    <Info className="size-3.5" aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );

  const stageCol = (
    <div className={`flex flex-col ${wide ? "gap-3" : "gap-3"}`}>
      {data.stages.map((s) => {
        const r = routeByStage[s.key];
        const skipped = !!r?.skipped;
        const gate = r?.gate ?? s.gate;
        const live = !skipped;
        const isActive = activeKey === `stage:${s.key}`;
        const tool = r?.tool ? toolById[r.tool] : null;
        return (
          <button
            key={s.key}
            type="button"
            ref={reg(`stage:${s.key}`)}
            onClick={() => setOpen({ kind: "stage", id: s.key })}
            className={`${nodeBase} ${live ? "border-primary/60" : "opacity-40"} ${isActive ? "ring-primary ring-2" : ""}`}
            style={live && gate ? glow(LIGHT.gate) : undefined}
          >
            <span className="text-muted-foreground w-4 shrink-0 text-[10px] tabular-nums">
              {s.n}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{tx(s.label)}</span>
              {skipped ? (
                <span className="text-muted-foreground block text-[10px]">
                  {t.skipped}
                </span>
              ) : !wide && tool ? (
                <span className="text-muted-foreground block text-[10px]">
                  {tool.label}
                </span>
              ) : null}
            </span>
            {gate && live ? (
              <span
                className="flex shrink-0 items-center gap-1 text-[10px]"
                title={`${t.sign} (${t.gateNames[gate] ?? gate})`}
                style={{ color: LIGHT.gate }}
              >
                <UserRound className="size-3.5" aria-hidden="true" />
                {t.gateNames[gate] ?? gate}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );

  const chosen = new Set(
    route.filter((r) => !r.skipped && r.tool).map((r) => r.tool as string),
  );
  const toolCol = (
    <div className={wide ? "flex flex-col gap-1.5" : "flex flex-wrap gap-1.5"}>
      {toolOrder.map((id) => {
        const tool = toolById[id];
        const on = chosen.has(id);
        const color = LIGHT[tool.state];
        const inRungs = openRungs.has(id);
        return (
          <button
            key={id}
            type="button"
            ref={reg(`tool:${id}`)}
            onClick={() => setOpen({ kind: "tool", id })}
            title={tool.state === "off" ? tool.why : tool.price ?? undefined}
            className={`${nodeBase} ${wide ? "" : "w-auto"} ${
              on ? "border-primary" : ""
            } ${tool.state === "off" ? "bg-muted/60 text-muted-foreground opacity-60" : ""} ${
              inRungs ? "border-dashed ring-1 ring-primary" : ""
            } ${activeKey === `tool:${id}` ? "ring-primary ring-2" : ""}`}
            style={on && tool.state !== "off" ? glow(color) : undefined}
          >
            <Dot color={color} lit={on && tool.state !== "off"} />
            <span className="min-w-0 break-words">{tool.label}</span>
          </button>
        );
      })}
    </div>
  );

  const colHead = (s: string) => (
    <div className="text-muted-foreground mb-2 text-[11px] font-medium uppercase tracking-wide">
      {s}
    </div>
  );

  const cols: [string, React.ReactNode][] = [
    [t.company, companyCol],
    [t.repo, repoCol],
    [t.brand, brandCol],
    [t.lane, laneCol],
    [t.stage, stageCol],
    [t.tool, toolCol],
  ];

  // ---------------------------------------------------------------- render
  return (
    <>
    <div ref={anchorRef} aria-hidden className="h-0 w-full" />
    <div
      dir={rtl ? "rtl" : "ltr"}
      lang={lang}
      style={wide && span ? { width: span } : undefined}
      className="not-prose relative z-40 my-6 rounded-md border bg-card/30 p-3 sm:p-4"
    >
      {/* filters */}
      <div className="mb-3 space-y-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-muted-foreground me-1 text-xs">{t.filterRepo}</span>
          {data.repos.map((r) => (
            <Button
              key={r.id}
              size="sm"
              variant={r.id === repoId ? "default" : "outline"}
              aria-pressed={r.id === repoId}
              onClick={() => pickRepo(r.id)}
            >
              {r.id}
            </Button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-muted-foreground me-1 text-xs">{t.filterBrand}</span>
          {brands.map((b) => (
            <Button
              key={b.id}
              size="sm"
              variant={b.id === brandId ? "default" : "outline"}
              aria-pressed={b.id === brandId}
              onClick={() => pickBrand(b.id)}
            >
              {tx(b.label)}
              {!b.ready ? (
                <span className="text-[10px] opacity-70">· {t.draft}</span>
              ) : null}
            </Button>
          ))}
          {!reduced ? (
            <Button
              size="sm"
              variant="secondary"
              className="ms-auto"
              onClick={() => {
                if (playing) stopPlay();
                else {
                  setStep(0);
                  setPlaying(true);
                }
              }}
            >
              {playing ? t.stop : t.play}
            </Button>
          ) : null}
        </div>
      </div>

      <div
        className="text-muted-foreground mb-2 min-h-5 text-xs"
        aria-live="polite"
      >
        {activeStage ? (
          <>
            <span className="text-foreground font-medium">
              {activeStage.n}. {tx(activeStage.label)}
            </span>
            {activeGate ? (
              <span style={{ color: LIGHT.gate }}>
                {" "}
                · {t.sign} ({t.gateNames[activeGate] ?? activeGate})
              </span>
            ) : null}
          </>
        ) : lane && brand ? (
          <>
            {tx(brand.label)} · {tx(lane.label)}
          </>
        ) : null}
      </div>

      {/* the map */}
      <div className={wide ? "overflow-x-auto pb-2" : ""}>
        <div
          ref={innerRef}
          className={`relative ${wide ? "min-w-[960px]" : ""}`}
        >
          <svg
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-0 size-full overflow-visible"
            fill="none"
          >
            {paths.map((p, i) => (
              <path
                key={i}
                d={p.d}
                strokeLinecap="round"
                className={p.lit ? undefined : "stroke-muted-foreground/20"}
                stroke={p.lit ? LIGHT.free : undefined}
                strokeWidth={p.lit ? 2.5 : 1}
                style={
                  p.lit
                    ? { filter: `drop-shadow(0 0 4px ${LIGHT.free})` }
                    : undefined
                }
              />
            ))}
          </svg>

          {wide ? (
            <div className="grid grid-cols-6 items-start gap-x-8">
              {cols.map(([h, c]) => (
                <div key={h} className="min-w-0">
                  {colHead(h)}
                  {c}
                </div>
              ))}
            </div>
          ) : (
            <div className="flex flex-col gap-8">
              {cols.map(([h, c]) => (
                <div key={h}>
                  {colHead(h)}
                  {c}
                </div>
              ))}
            </div>
          )}

          <span
            ref={busRef}
            aria-hidden="true"
            className="pointer-events-none absolute start-0 top-0 z-20 size-4 rounded-full"
            style={{
              left: 0,
              display: playing ? "block" : "none",
              background: LIGHT.free,
              boxShadow: `0 0 14px 4px ${LIGHT.free}`,
            }}
          />
        </div>
      </div>

      {/* legend */}
      <div className="mt-4 space-y-1 border-t pt-3 text-[11px]">
        <div className="text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="text-foreground font-medium">{t.legend}</span>
          <span className="flex items-center gap-1.5">
            <Dot color={LIGHT.free} lit /> {t.free}
          </span>
          <span className="flex items-center gap-1.5">
            <Dot color={LIGHT.paid} lit /> {t.paid}
          </span>
          <span className="flex items-center gap-1.5">
            <Dot color={LIGHT.off} /> {t.off}
          </span>
          <span className="flex items-center gap-1.5" style={{ color: LIGHT.gate }}>
            <UserRound className="size-3.5" aria-hidden="true" /> {t.gate}
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-5 rounded" style={{ background: LIGHT.free, boxShadow: glow(LIGHT.free).boxShadow }} /> {t.road}
          </span>
        </div>
        <p className="text-muted-foreground">{t.note}</p>
      </div>

      <Dialog open={open !== null} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent
          dir={rtl ? "rtl" : "ltr"}
          className="max-h-[85vh] overflow-y-auto sm:max-w-lg"
        >
          {open ? (
            <Detail
              sel={open}
              lang={lang}
              route={routeByStage}
              repoId={repoId}
              brandId={brandId}
              laneId={laneId}
              onPick={(k, id) => {
                if (k === "repo") pickRepo(id);
                if (k === "brand") pickBrand(id);
                if (k === "lane") pickLane(id);
                setOpen(null);
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
    </>
  );
}

// ------------------------------------------------------------------- dialog

function Detail({
  sel,
  lang,
  route,
  repoId,
  brandId,
  laneId,
  onPick,
}: {
  sel: Sel;
  lang: "en" | "ar";
  route: Record<string, Step>;
  repoId: string;
  brandId: string;
  laneId: string;
  onPick: (kind: string, id: string) => void;
}) {
  const t = UI[lang] as Dict;
  const tx = (o: Tx) => o[lang];
  let title = sel.id;
  let line = "";
  let badges: string[] = [];
  let rows: [string, string][] = [];
  let lists: { title: string; items: string[] }[] = [];
  let pick: { kind: string; id: string; on: boolean } | null = null;

  const toolName = (id: string) => toolById[id]?.label ?? id;

  if (sel.kind === "company") {
    title = tx(data.company.label);
    line = t.companyLine;
    lists = [
      { title: t.models, items: data.company.models.map((m) => tx(m.label)) },
      {
        title: t.knowledge,
        items: data.company.knowledge.map((k) => `${tx(k.label)} · ${k.path}`),
      },
    ];
  } else if (sel.kind === "model") {
    title = tx(data.company.models.find((m) => m.id === sel.id)!.label);
    line = t.modelLine;
  } else if (sel.kind === "knowledge") {
    const k = data.company.knowledge.find((x) => x.id === sel.id)!;
    title = tx(k.label);
    line = t.knowledgeLine;
    rows = [[t.path, k.path]];
  } else if (sel.kind === "repo") {
    const r = data.repos.find((x) => x.id === sel.id)!;
    title = r.id;
    line = t.repoLine;
    rows = [[t.brandOf, tx(brandById[r.brand].label)]];
    pick = { kind: "repo", id: r.id, on: r.id === repoId };
  } else if (sel.kind === "brand") {
    const b = brandById[sel.id];
    title = tx(b.label);
    line = t.brandLine;
    if (!b.ready) badges = [t.draft];
    lists = [{ title: t.lanes, items: b.lanes.map((l) => tx(laneById[l].label)) }];
    pick = { kind: "brand", id: b.id, on: b.id === brandId };
  } else if (sel.kind === "lane") {
    const l = laneById[sel.id];
    const p = data.purposes.find((x) => x.id === l.purpose);
    title = tx(l.label);
    line = tx(l.hint);
    if (p) badges = [p[lang]];
    const d = l.defaults;
    rows = [
      [t.length, d.length],
      [t.ratio, d.ratio],
      [t.platform, d.platform],
    ].filter((r): r is [string, string] => !!r[1]);
    lists = [
      { title: t.gates, items: l.gates },
      {
        title: t.skips,
        items: l.skip.map((k) => (stageByKey[k] ? tx(stageByKey[k].label) : k)),
      },
    ];
    pick = { kind: "lane", id: l.id, on: l.id === laneId };
  } else if (sel.kind === "stage") {
    const s = stageByKey[sel.id];
    const r = route[s.key];
    title = `${s.n}. ${tx(s.label)}`;
    const gate = r?.gate ?? s.gate;
    line = gate
      ? `${t.sign}: ${t.gateNames[gate] ?? gate}.`
      : r?.skipped
        ? t.skipped
        : "";
    if (r?.skipped) badges = [t.skipped];
    rows = [
      [t.tool_, r?.tool ? toolName(r.tool) : t.none],
      [t.workLane, s.lane],
      [t.asks, s.ask],
    ];
    if (gate) rows.push([t.gateName, t.gateNames[gate] ?? gate]);
    if (s.knowledge) rows.push([t.readsKnowledge, t.yes]);
    const rungs = r?.rungs?.length ? r.rungs : [s.tool];
    lists = [
      { title: t.rungs, items: rungs.map(toolName) },
      ...Object.entries(s.pieces ?? {}).map(([g, ids]) => ({
        title: g,
        items: ids.map(toolName),
      })),
    ];
  } else if (sel.kind === "tool") {
    const tl = toolById[sel.id];
    title = tl.label;
    line =
      tl.state === "off"
        ? (tl.why ?? t.stateOff)
        : tl.state === "paid"
          ? t.statePaid
          : t.stateFree;
    badges = [t.kinds[tl.kind] ?? tl.kind];
    rows = [[t.state, tl.state]];
    if (tl.skill) rows.push([t.skill, tl.skill]);
    if (tl.price) rows.push([t.price, tl.price]);
    if (tl.lane) rows.push([t.workLane, tl.lane]);
  }

  return (
    <>
      <DialogHeader className="text-start">
        <div className="flex flex-wrap items-center gap-2 pe-6">
          <DialogTitle>{title}</DialogTitle>
          {badges.map((b) => (
            <Badge key={b} variant="secondary">
              {b}
            </Badge>
          ))}
        </div>
        <DialogDescription>{line || title}</DialogDescription>
      </DialogHeader>

      {rows.length ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          {rows.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="break-words">{v}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      {lists
        .filter((l) => l.items.length)
        .map((l) => (
          <div key={l.title}>
            <div className="mb-1 text-xs font-medium uppercase">{l.title}</div>
            <ul className="ms-5 list-disc space-y-1 text-sm">
              {l.items.map((it, i) => (
                <li key={i}>{it}</li>
              ))}
            </ul>
          </div>
        ))}

      {pick ? (
        <Button
          size="sm"
          disabled={pick.on}
          onClick={() => onPick(pick.kind, pick.id)}
        >
          {pick.on ? t.selected : t.select}
        </Button>
      ) : null}
    </>
  );
}
