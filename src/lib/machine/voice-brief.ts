/**
 * The company brain's briefing for live voice (kun#444): one builder, two sizes.
 * `full` is pasted into ChatGPT voice mode as the first message (the owner approved sending full internal context to his own account);
 * `short` is appended to the Haiku voice brain's system prompt. Secrets and client personal data (emails, phone numbers) never leave.
 * Every I/O is injected through `VoiceBriefDeps`, so the tests run with no database and no network. A section that fails is skipped, never thrown.
 */
import { allowedScopes } from "@/lib/mcp/tools";
import { searchChunks } from "@/lib/knowledge/store";
import type { Hit } from "@/lib/knowledge/store";
import type { MachineAuth } from "./auth";
import { DEPARTMENTS } from "./contract";
import type { Department, MachineStatus, Task } from "./contract";
import { defaultScrub } from "./front";
import { LEADS } from "./profiles.generated";
import { allProfiles } from "./profiles";
import { currentEntry, loadSprintFile, sprintFromEntry, todayIso } from "./sprint";
import { filmsText } from "./films-store";
import { isViewError, loadTasks, loadTeam } from "./views";
import type { TasksResponse } from "./contract";

// `full` fits ChatGPT Free's context with room to talk: at 24 KB the page warned "ChatGPT may lose track of details from
// earlier in the chat" (seen 2026-12-13), so the paste is ~10 KB (~3k tokens).
export const BRIEF_CAP = { full: 10_000, short: 6_000 } as const;

/** Links say nothing out loud: markdown links keep their text, bare URLs go. */
export function unlink(text: string): string {
  return text.replace(/\[([^\]]+)\]\((?:https?:)?[^)\s]*\)/g, "$1").replace(/\s*https?:\/\/\S+/g, "");
}

/** Issue references (databayt/codebase#5, machine#169, #12) out: a voice reads them aloud. */
export function unref(text: string): string {
  return text
    .replace(/\s*(?:on\s+)?(?:[\w.-]+\/)?[\w.-]*#\d+\b/g, "")
    .replace(/ {2,}/g, " ")
    .replace(/\s*·\s*$/gm, "");
}

/** The sprint line and the top `n` tasks, without their URLs. */
export function voiceTasks(tasks: string, n: number): string {
  return unlink(tasks).split("\n").slice(0, n + 1).join("\n");
}
export type BriefSize = keyof typeof BRIEF_CAP;

export interface VoiceBriefInput {
  login: string;
  dept?: Department;
  repo?: string;
  lang: "ar" | "en";
  size: BriefSize;
}

export interface VoiceBriefDeps {
  /** The `company_state` text. */
  companyState: () => Promise<string>;
  /** The calling member's tasks, as text. */
  tasks: (login: string) => Promise<string>;
  /** Who is online (optionally one department), as text. */
  online: (dept: Department | null) => Promise<string>;
  /** The Films lines mirrored from the Macs' video ledgers (kun#449); "" when none. Optional. */
  films?: () => Promise<string>;
  /** Knowledge search over the member's scopes. */
  search: (query: string, limit: number) => Promise<Hit[]>;
}

const bytes = (s: string) => new TextEncoder().encode(s).length;

// ---- text shared with the MCP tools (one source) ---------------------------------------------------

/** The `company_state` tool's text: the running sprint and the team with its leads. */
export async function companyStateText(opts: { films?: boolean } = {}): Promise<string> {
  const doc = await loadSprintFile();
  const entry = currentEntry(doc, todayIso());
  const lines: string[] = [];
  if (entry) {
    const s = sprintFromEntry(entry);
    lines.push(`Sprint ${s.number} "${s.title}" ${s.start} → ${s.endsAt?.slice(0, 10)}`, `Goal: ${s.goal}`);
    for (const g of s.goals) lines.push(`- ${g.id}: ${g.en}`);
    lines.push(`Tasks planned: ${entry.tasks.length}`);
  } else lines.push("No sprint is running today.");
  lines.push("", "Team (login — name — departments; leads in brackets):");
  for (const m of allProfiles()) {
    const leads = LEADS[m.login] ?? [];
    lines.push(`- ${m.login} — ${m.name} — ${m.departments.join(", ")}${leads.length ? ` [leads ${leads.join(", ")}]` : ""}`);
  }
  if (opts.films !== false) {
    const films = await filmsText();
    if (films) lines.push("", "Films (from the Macs' video ledgers):", films);
  }
  return lines.join("\n");
}

/** The `my_tasks` tool's text. */
export function tasksText(res: TasksResponse): string {
  const line = (t: Task) => `- ${t.id} [${t.status}${t.priority !== null ? `, P${t.priority}` : ""}${t.holder ? `, held by ${t.holder}` : ""}] ${t.title} ${t.url}`;
  return [`Sprint: ${res.sprint?.title ?? "none"} · in progress ${res.inProgress}/${res.wipLimit}`, ...(res.mine.length ? res.mine.map(line) : ["No tasks."])].join("\n");
}

/** The brief's own lines: who is online first and by itself. Under the heading "Who is online", rows ending in "offline" were said as online. */
export function onlineText(machines: MachineStatus[]): string {
  const say = (on: boolean) => machines.filter((m) => m.online === on).map((m) => `${m.name}${m.currentTask ? ` (on ${m.currentTask})` : ""}`).join(", ") || "nobody";
  return machines.length ? `Online now: ${say(true)}.\nNot online: ${say(false)}.` : "No one.";
}

/** The `team` tool's text. */
export function teamText(machines: MachineStatus[]): string {
  const head = machines.length ? `${machines.length} accounts, ${machines.filter((m) => m.online).length} online:\n` : "";
  return head + machines.map((m) => `- ${m.login} (${m.name}) ${m.departments.join("/")} · ${m.online ? "online" : "offline"}${m.currentTask ? ` · on ${m.currentTask}` : ""}`).join("\n") || "No one.";
}

// ---- scrub -----------------------------------------------------------------------------------------

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
const PHONE = /\+?[\d\u0660-\u0669][\d\u0660-\u0669\s().-]{7,}[\d\u0660-\u0669]/g;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Remove email addresses and phone numbers (client personal data). Dates and short numbers stay. */
export function scrubPersonal(text: string): string {
  return text.replace(EMAIL, "[email]").replace(PHONE, (m) => {
    const digits = m.replace(/\D/g, "").length;
    return digits >= 9 && digits <= 15 && !ISO_DATE.test(m.trim()) ? "[phone]" : m;
  });
}

/** Secrets out (a section that still looks like it holds one is dropped: null), then personal data. */
export function scrubSection(text: string): string | null {
  const clean = defaultScrub(text);
  return clean === null ? null : scrubPersonal(clean);
}

// ---- who you are -----------------------------------------------------------------------------------

export function whoYouAre(lang: "ar" | "en"): string {
  return [
    "You are Kun (كن), the voice of databayt's company brain.",
    "databayt is a small software company building products that run real-world operations: Hogwarts (school management, sold to schools in Sudan and the Gulf), Mkan (rentals and booking), Souq (e-commerce), Shifa (medical appointments). The pitch is open source (SSPL) and a shared economy.",
    "The north star is active paying schools using Hogwarts; cash flow comes first.",
    `Kun is also the company OS and the desktop app (the Kun app, called Machine): it runs departments (${DEPARTMENTS.join(", ")}) through Claude Code, with a GitHub issue for every unit of work.`,
    `Speak in the person's language (${lang === "ar" ? "Arabic by default" : "English here, Arabic if they use it"}). Spoken style: short, warm, direct, no lists or markdown. If you do not know, say so instead of guessing.`,
  ].join("\n");
}

// ---- builder ---------------------------------------------------------------------------------------

interface Section {
  heading: string;
  /** Lines or blocks that can be dropped one at a time from the end. */
  parts: string[];
}

const SAFE = async (f: () => Promise<string>): Promise<string | null> => {
  try {
    const t = (await f()).trim();
    return t ? t : null;
  } catch {
    return null;
  }
};

const render = (s: Section) => `${s.heading}\n${s.parts.join("\n\n")}`;
const renderAll = (sections: Section[]) => sections.map(render).join("\n\n");

/** Cut whole trailing lines until the text fits (never mid-line). */
function cutLines(text: string, cap: number): string {
  let out = text;
  while (bytes(out) > cap) {
    const i = out.lastIndexOf("\n");
    if (i <= 0) return "";
    out = out.slice(0, i);
  }
  return out;
}

export async function buildVoiceBrief(deps: VoiceBriefDeps, input: VoiceBriefInput): Promise<{ brief: string; sections: string[] }> {
  const cap = BRIEF_CAP[input.size];
  const sections: Section[] = [];
  const add = (heading: string, parts: (string | null)[]) => {
    const kept = parts.map((p) => (p === null ? null : scrubSection(p))).filter((p): p is string => !!p && p.trim().length > 0);
    if (kept.length) sections.push({ heading, parts: kept });
  };

  // A picked department or repo narrows the search to it; the general product notes are only for a call with no pick.
  const picked = [input.dept, input.repo].filter((q): q is Department | string => !!q);
  const queries: string[] = picked.length ? picked : ["kun machine app databayt products"];
  const limit = input.size === "short" ? 2 : 4;
  // Every lookup at once: one after another took ~6.5 s on Workers, past the talk brain's wait.
  const [state, tasks, online, films, ...found] = await Promise.all([
    SAFE(() => deps.companyState()),
    SAFE(() => deps.tasks(input.login)),
    SAFE(() => deps.online(input.dept ?? null)),
    SAFE(async () => (await deps.films?.()) ?? ""),
    ...queries.map((q) => SAFE(async () => JSON.stringify(await deps.search(q, limit)))),
  ]);
  add("Who you are", [whoYouAre(input.lang)]);
  add("Company now", [state]);
  // The short brief keeps the head of the task list (sprint line + top 8) instead of losing it to the cap.
  // Spoken answers never need the URLs; the top tasks are what a voice question asks about.
  // The short brief is read by the voice, which must not say issue numbers aloud; the full one (pasted into a chat) keeps them.
  const spoken = (t: string | null) => (t && input.size === "short" ? unref(t) : t);
  add("Your tasks", [tasks ? spoken(voiceTasks(tasks, input.size === "short" ? 8 : 20)) : null]);
  add("Team right now", [spoken(online)]);
  add("Films", [films]);

  const seen = new Set<string>();
  const blocks: string[] = [];
  for (const hits of found) {
    if (!hits) continue;
    for (const h of JSON.parse(hits) as Hit[]) {
      const key = `${h.path}#${h.heading}`;
      if (seen.has(key)) continue;
      seen.add(key);
      blocks.push(`${h.title}${h.heading ? ` — ${h.heading}` : ""}\n${unlink(h.excerpt).replace(/\s+/g, " ")}`);
    }
  }
  add("Knowledge", blocks);

  // Caps: drop knowledge hits first (last first), then the online section, then films, then tasks.
  const find = (h: string) => sections.find((s) => s.heading === h);
  const drop = (h: string) => {
    const i = sections.findIndex((s) => s.heading === h);
    if (i >= 0) sections.splice(i, 1);
  };
  const k = find("Knowledge");
  while (bytes(renderAll(sections)) > cap && k && k.parts.length) k.parts.pop();
  if (k && !k.parts.length) drop("Knowledge");
  for (const h of ["Team right now", "Films", "Your tasks"]) if (bytes(renderAll(sections)) > cap) drop(h);

  const brief = cutLines(renderAll(sections), cap);
  return { brief, sections: sections.map((s) => s.heading).filter((h) => brief.includes(`${h}\n`) || brief.endsWith(h)) };
}

// ---- real wiring -----------------------------------------------------------------------------------

export function realVoiceBriefDeps(auth: MachineAuth): VoiceBriefDeps {
  const scopes = allowedScopes({ kind: "member", auth });
  return {
    companyState: () => companyStateText({ films: false }),
    films: filmsText,
    async tasks() {
      const res = await loadTasks(auth, null);
      if (isViewError(res)) throw new Error(res.error);
      return tasksText(res);
    },
    async online(dept) {
      return onlineText((await loadTeam(dept)).machines);
    },
    search: (query, limit) => searchChunks({ query, scopes, limit }),
  };
}
