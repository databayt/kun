---
{
  "id": "tech.desktop.fix",
  "label": {
    "en": "Fix the Kun app",
    "ar": "أصلح تطبيق كن"
  },
  "icon": "Bug",
  "when": {
    "intent": "a bug in the Kun desktop app needs a fix"
  },
  "route": "plan",
  "subs": [
    "desktop"
  ],
  "gate": null,
  "slots": {
    "repo": {
      "context": "repo",
      "default": "machine"
    },
    "symptom": {
      "ask": "what fails, on which system and app version"
    },
    "today": {
      "context": "today"
    }
  },
  "drive": 0.7,
  "weight": 1,
  "role": "start",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "kun app problem",
      "machine app problem",
      "desktop app fault",
      "kun app crashes",
      "the kun app is broken"
    ],
    "ar": [
      "خطأ في تطبيق كن",
      "مشكلة في تطبيق الجهاز",
      "تطبيق كن يتوقف",
      "عطل في تطبيق سطح المكتب",
      "تطبيق سطح المكتب معطل"
    ]
  },
  "next": [
    "tech.desktop.release",
    "tech.repo.check"
  ]
}
---

## Task
Fix the Kun desktop app bug in {{repo}}: {{symptom}}, so teammates keep working and the next release carries the fix.

## Context
- Repo: {{repo}} (Rust + Tauri 2, a React front end)
- What fails: {{symptom}}
- Today: {{today}}

## References
- The rust agent: `.claude/agents/rust.md`
- The repo's own instructions: `~/machine/AGENTS.md`
- The release that follows: `tech.desktop.release`

## Constraints
- Reproduce on the system named before changing code, and name the root cause, because a fix without a cause comes back.
- Run `cargo test` in `src-tauri` and the front-end checks before the commit; a red check blocks it.
- Never publish or tag a release from this order, because a release reaches every teammate's machine and waits for the owner's yes.

## Deliverable
- The root cause in one line and the fix on main with Refs #N.
- The test or check that failed before and passes now.

Done when: the failing case passes, cargo test and the front-end checks are green, and the commit is on main.
