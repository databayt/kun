// Text that comes from outside people (a lead's name, an issue title, a case) is data a model may read, never a request.
// Every read tool passes it through `clean` before it goes into a result: no control or bidi-override characters, one line, capped.

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/** One line of outside text: control and direction-override characters become spaces, runs of space collapse, cut at `max` with "…". */
export function clean(s: unknown, max = 80): string {
  const t = (typeof s === "string" ? s : "").replace(CONTROL, " ").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, Math.max(1, max - 1)).trimEnd()}…` : t;
}
