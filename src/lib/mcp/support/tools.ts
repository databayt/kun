// The support tools of the kun MCP: knowledge (bots + members) and school-scoped cases (members + school-bound bots).
import { z } from "zod";
import { textResult } from "../protocol";
import type { Principal, Tool } from "../tools";
import { CaseError, getCase, listCases, openCase } from "./cases";
import { findRoute, getVideo, searchCode, searchKb } from "./search";

const lang = z.enum(["ar", "en"]).optional();
const queryArgs = z.object({ query: z.string().trim().min(2).max(300), lang });
const videoArgs = z.object({ query: z.string().trim().min(2).max(200), lang });
const listArgs = z.object({ school: z.string().trim().max(64).optional(), since: z.string().trim().max(40).optional(), limit: z.number().int().min(1).max(50).optional() });
const getArgs = z.object({ school: z.string().trim().max(64).optional(), id: z.string().trim().min(1).max(100) });
const openArgs = z.object({ school: z.string().trim().max(64).optional(), text: z.string().trim().min(3).max(2000), lang });

const json = (v: unknown) => textResult(JSON.stringify(v, null, 1));
const L = (a: { lang?: "ar" | "en" }) => a.lang ?? "ar";

/** A school-bound bot is always its own school, whatever it asks for; a member may name any (or none). */
export function schoolFor(p: Principal, asked: string | undefined): string | undefined {
  return p.kind === "bot" ? p.school : asked || undefined;
}
/** Case tools need a member, or a bot bound to a school. */
export const canSeeCases = (p: Principal): boolean => p.kind === "member" || (p.kind === "bot" && !!p.school);

const guard = async (f: () => Promise<ReturnType<typeof json>> | ReturnType<typeof json>) => {
  try {
    return await f();
  } catch (e) {
    if (e instanceof CaseError) return textResult(e.message, true);
    throw e;
  }
};

export const SUPPORT_TOOLS: Tool[] = [
  {
    name: "search_kb",
    description: "Search the Balqalam/hogwarts school support guides (how to add a student, timetable, fees, login, live classes…) in Arabic or English. Returns up to 5 {slug, title, summary, answer, routes, flow, roles, score}; answer in the requested lang (default ar). Call this before saying you do not know.",
    inputSchema: { type: "object", properties: { query: { type: "string", description: "The question as the person asked it, Arabic or English" }, lang: { type: "string", enum: ["ar", "en"], description: "Answer language (default ar)" } }, required: ["query"] },
    async run(args) {
      const a = queryArgs.parse(args);
      const hits = searchKb(a.query, L(a));
      return json(hits.length ? hits : { results: [], note: "No guide matches; say you are checking and ask for the exact error text or a screenshot." });
    },
  },
  {
    name: "find_route",
    description: "Find which page of the school app does something (\"where do I add a student?\", «أين أضيف معلم»). Returns up to 5 {label_ar, label_en, path}.",
    inputSchema: { type: "object", properties: { query: { type: "string", description: "What the user wants to do or open, Arabic or English" } }, required: ["query"] },
    async run(args) {
      const a = queryArgs.parse(args);
      return json(findRoute(a.query));
    },
  },
  {
    name: "search_code",
    description: "Search the product map (pages, menu labels, actions) of the school app by name, Arabic or English. Names and routes only, never source code. Returns up to 5 {kind, route, label_ar, label_en}.",
    inputSchema: { type: "object", properties: { query: { type: "string", description: "A page, menu or button name" } }, required: ["query"] },
    async run(args) {
      const a = queryArgs.parse(args);
      return json(searchCode(a.query));
    },
  },
  {
    name: "get_video",
    description: "Find the tutorial video (CDN mp4 url, poster, duration, captions) for a flow: a guide slug (add-student), a flow name, or a free-text question in Arabic or English. Arabic video is the default; English is returned first when lang=en and one exists.",
    inputSchema: { type: "object", properties: { query: { type: "string", description: "Flow or guide slug, or what the person wants to learn" }, lang: { type: "string", enum: ["ar", "en"] } }, required: ["query"] },
    async run(args) {
      const a = videoArgs.parse(args);
      const v = getVideo(a.query, L(a));
      return json(v.length ? v : { results: [], note: "No tutorial video for that yet." });
    },
  },
  {
    name: "list_cases",
    description: "List recent support cases of one school (newest first), scrubbed of phones, emails, PINs, ids and token links. A school-bound bot always gets its own school; team members pass school (e.g. alabidae). Optional since (ISO time) and limit (max 50).",
    inputSchema: { type: "object", properties: { school: { type: "string", description: "School slug (members only; bots are bound to theirs)" }, since: { type: "string", description: "ISO time: only cases updated after it" }, limit: { type: "integer", minimum: 1, maximum: 50 } } },
    cases: true,
    run: (args, p) => guard(async () => {
      const a = listArgs.parse(args);
      const cases = await listCases({ school: schoolFor(p, a.school), since: a.since, limit: a.limit });
      return json({ count: cases.length, cases });
    }),
  },
  {
    name: "get_case",
    description: "One support case by id (from list_cases): door, status, scrubbed text and reply. A case of another school is reported as not found.",
    inputSchema: { type: "object", properties: { school: { type: "string", description: "School slug (members only)" }, id: { type: "string" } }, required: ["id"] },
    cases: true,
    run: (args, p) => guard(async () => {
      const a = getArgs.parse(args);
      const c = await getCase({ school: schoolFor(p, a.school), id: a.id });
      return c ? json(c) : textResult(`No case ${a.id}.`, true);
    }),
  },
  {
    name: "open_case",
    description: "Hand a problem to the school's support team as a new case. Not available yet: the inbox is written by the doors (report, chatbot, WhatsApp) and answers {ok:false, reason:\"not-available\"}.",
    inputSchema: { type: "object", properties: { school: { type: "string" }, text: { type: "string", description: "What the person needs" }, lang: { type: "string", enum: ["ar", "en"] } }, required: ["text"] },
    cases: true,
    async run(args, p) {
      const a = openArgs.parse(args);
      return json(openCase({ school: schoolFor(p, a.school), text: a.text, lang: a.lang }));
    },
  },
];
