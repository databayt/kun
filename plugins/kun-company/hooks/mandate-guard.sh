#!/usr/bin/env bash
# mandate-guard.sh — PreToolUse(Bash): what an unattended run may never do.
#
# Active only when KUN_MANDATE=1 (set by `gabriel run`, so by every queued task). An attended
# session is untouched: there the person at the keyboard is the gate. Under the mandate, a
# Bash command that matches engine.json → mandate.blocked_commands is blocked (exit 2, the
# reason goes back to the model): a production deploy, a publish, a message to a person,
# spend, a delete, a change to engine or billing settings. The run is told to stop and say
# what is needed; the owner does that part himself.
#
# The contract in the prompt asks for the same thing in words. This hook is what makes it
# hold when the words are ignored. Patterns live in engine.json so the owner can tune them;
# with engine.json or node missing the guard fails CLOSED for an unattended run.
# Installed at ~/.claude/hooks/mandate-guard.sh; canonical copy in kun.

[ "${KUN_MANDATE:-}" = 1 ] || { cat >/dev/null; exit 0; }   # drain stdin so the caller never sees a broken pipe
json="$(cat)"
engine="${KUN_DIR:-$HOME/kun}/.claude/engine.json"
# A path as node can open it: Git Bash hands out /c/Users/x, node on Windows wants C:/Users/x.
wp() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi; }
# The program is held in a variable, not inline in $( ), so macOS bash 3.2 parses it.
IFS= read -r -d '' js <<'JS'
const fs = require("fs");
const raw = process.env.HOOK_JSON || "";
// an empty or missing value counts as {}, a non-object raises
const dict = (x) => {
  if (!x || (Array.isArray(x) && !x.length)) return {};
  if (typeof x !== "object" || Array.isArray(x)) throw new TypeError("not an object");
  return x;
};
let cmd;
try {
  cmd = dict(dict(JSON.parse(raw || "{}")).tool_input).command || "";
} catch (e) {
  cmd = raw;
}
let rules;
try {
  rules = dict(dict(JSON.parse(fs.readFileSync(process.argv[1], "utf8"))).mandate).blocked_commands || [];
  if (!Array.isArray(rules)) throw new TypeError("rules");
} catch (e) {
  console.log("unreadable"); process.exit(0);
}
for (const r of rules) {
  // a malformed rule or a non-text command raises: no verdict, so the caller fails closed
  if (typeof cmd !== "string" || typeof r !== "object" || r === null || typeof r.pattern !== "string") throw new TypeError("bad rule");
  let re;
  try { re = new RegExp(r.pattern.replace(/^\(\?i\)/, ""), "i"); } catch (e) { continue; }   // a pattern that does not compile is skipped
  if (re.test(cmd)) {
    if (r.rule === undefined) throw new TypeError("rule has no name");
    console.log("block\t" + r.rule); process.exit(0);
  }
}
console.log("allow");
JS
verdict=$(HOOK_JSON="$json" node -e "$js" "$(wp "$engine")" 2>/dev/null)
case "$verdict" in
    allow) exit 0 ;;
    block*)
        rule="${verdict#block	}"
        {
            echo "BLOCKED by the mandate (engine.json → mandate): this run is unattended, and \"$rule\" always waits for the owner."
            echo "Do not look for another way to do it. Finish what is allowed, then stop and say exactly what is needed."
        } >&2
        exit 2
        ;;
    *)
        echo "BLOCKED: the mandate could not be read (engine.json or node missing) — an unattended run does not go on without it." >&2
        exit 2
        ;;
esac
