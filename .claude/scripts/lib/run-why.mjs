// run-why.mjs — why a headless run ended, in words. Claude prints harmless warnings to stderr, and one of them (a fresh copy is
// an untrusted workspace) used to stand in for the real reason: mkan#186 had run out of turns and then of time. Pure.

const NOISE = [/^Ignoring \d+ permissions\.\w+ entr(?:y|ies) from .*has not been trusted/i]

/** stderr without the warnings that never stop a run. */
export const realErr = (err = "") => String(err).split("\n").filter((l) => l.trim() && !NOISE.some((re) => re.test(l.trim()))).join("\n").trim()

/** out: the CLI's JSON result or null. The run's own answer comes first, then the limit it hit, then what stderr really said. */
export function runWhy({ out = null, err = "", code = null, timedOut = false, minutes = null, turns = null }) {
  if (out?.result) return out.result
  if (timedOut) return `stopped at the ${minutes}-minute budget`
  if (out?.subtype === "error_max_turns") return `stopped at the ${turns ?? "?"}-turn budget`
  const said = realErr(err)
  if (said) return said.slice(-600)
  return out?.subtype && out.subtype !== "success" ? `the run ended with ${out.subtype}` : `no output (exit ${code ?? "unknown"})`
}
