// Pure parts of the funding wave (kun#280): the pick order, the variant per program, the body hashes. No I/O, so node --test covers it.
import { createHash } from "node:crypto";

export const WAVE_SIZE = 10;
const STATUS_RANK = { ELIGIBLE: 0, TO_REVIEW: 1 };
const BENEFICIARY_RANK = { DATABAYT: 0, HOGWARTS: 0, FOUNDER: 1 };
const ARABIC_COUNTRIES = new Set(["SUDAN", "SAUDI_ARABIA", "UAE", "QATAR", "GULF_OTHER"]);

export const sha256 = (s) => createHash("sha256").update(s).digest("hex");

const deadlineMs = (p) => {
  const t = p.deadline ? Date.parse(p.deadline) : NaN;
  return Number.isNaN(t) ? Infinity : t; // null = rolling, last
};

/** Open for a wave: ELIGIBLE or TO_REVIEW, and not past its deadline. */
export const isCandidate = (p, now = Date.now()) => p.status in STATUS_RANK && deadlineMs(p) >= now;

/** ELIGIBLE before TO_REVIEW, deadline soonest (rolling last), ladder rung ascending, Databayt/Hogwarts before Founder, then id. */
export function comparePrograms(a, b) {
  return (
    STATUS_RANK[a.status] - STATUS_RANK[b.status] ||
    (deadlineMs(a) === deadlineMs(b) ? 0 : deadlineMs(a) < deadlineMs(b) ? -1 : 1) ||
    (a.ladderRung ?? 99) - (b.ladderRung ?? 99) ||
    (BENEFICIARY_RANK[a.beneficiary] ?? 1) - (BENEFICIARY_RANK[b.beneficiary] ?? 1) ||
    String(a.id).localeCompare(String(b.id))
  );
}

/** The next wave's programs: candidates not already in `taken`, in pick order, at most `size`. */
export function pickWave(programs, { size = WAVE_SIZE, taken = new Set(), now = Date.now() } = {}) {
  return programs
    .filter((p) => !taken.has(p.id) && isCandidate(p, now))
    .sort(comparePrograms)
    .slice(0, size);
}

/** The opener family a program type belongs to. */
export function audienceOf(type) {
  if (type === "SPONSOR") return "sponsor";
  if (type === "ANGEL" || type === "VC") return "investor";
  if (type === "ACCELERATOR" || type === "INCUBATOR") return "accelerator";
  return "grant";
}

/** The active variant for a program: its audience, Arabic for Sudan and the Gulf, else English (falls back to the other language). `turn` rotates through the active angles, so a batch can compare them. */
export function variantFor(program, variants, turn = 0) {
  const audience = audienceOf(program.programType);
  const want = ARABIC_COUNTRIES.has(program.country) ? "ar" : "en";
  const pool = variants.filter((v) => v.active !== false && v.audience === audience);
  const inLang = pool.filter((v) => v.lang === want);
  const from = inLang.length ? inLang : pool.filter((v) => v.lang === pool[0].lang);
  return from.length ? from[turn % from.length].id : null;
}

/** Variants whose stored bodyHash no longer matches their body (an edit not yet re-hashed). */
export const brokenHashes = (variants) => variants.filter((v) => v.bodyHash !== sha256(v.body)).map((v) => v.id);

export function buildProposal(wave, picks, variants, now = new Date()) {
  // One turn count per audience and language: a shared one could give an audience the same angle every time.
  const turns = {};
  const rows = picks.map((p) => {
    const key = `${audienceOf(p.programType)}:${ARABIC_COUNTRIES.has(p.country)}`;
    const turn = (turns[key] ??= 0);
    turns[key]++;
    return { programId: p.id, type: p.programType, variantId: variantFor(p, variants, turn) };
  });
  const used = [...new Set(rows.map((r) => r.variantId).filter(Boolean))].sort();
  return {
    wave,
    kind: "funding",
    createdAt: now.toISOString(),
    size: rows.length,
    approved: null,
    variants: used.map((id) => ({ id, bodyHash: sha256(variants.find((v) => v.id === id).body) })),
    rows,
  };
}

/** The ids of proposal variants whose body in `variants` has moved since the proposal was drawn. */
export function staleVariants(proposal, variants) {
  return proposal.variants
    .filter((pv) => sha256(variants.find((v) => v.id === pv.id)?.body ?? "") !== pv.bodyHash)
    .map((pv) => pv.id);
}

export const approveProposal = (proposal, by, now = new Date()) => ({ ...proposal, approved: { by, at: now.toISOString() } });

export const SCORE_STATUSES = ["SUBMITTED", "INTERVIEW", "ACCEPTED", "REJECTED", "CLAIMED"];

/** Counts for one wave from live program statuses. Exact status counts: a program now Interview is not also counted Submitted. */
export function scoreWave(proposal, liveById, now = new Date()) {
  const counts = Object.fromEntries(SCORE_STATUSES.map((s) => [s.toLowerCase(), 0]));
  let missing = 0;
  for (const r of proposal.rows) {
    const s = liveById.get(r.programId)?.status;
    if (!s) missing++;
    else if (s.toLowerCase() in counts) counts[s.toLowerCase()]++;
  }
  return { wave: proposal.wave, asOf: now.toISOString(), size: proposal.size, approved: proposal.approved, ...counts, missing };
}
