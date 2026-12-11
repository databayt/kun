---
{
  "id": "tech.mobile.fix",
  "label": {
    "en": "Fix the mobile app",
    "ar": "أصلح تطبيق الجوال"
  },
  "icon": "Smartphone",
  "when": {
    "intent": "the iOS or Android app, or the installed web app, misbehaves"
  },
  "route": "plan",
  "subs": [
    "mobile"
  ],
  "gate": null,
  "slots": {
    "repo": {
      "context": "repo",
      "default": "hogwarts"
    },
    "platform": {
      "choice": [
        "android",
        "ios",
        "pwa"
      ],
      "default": "android"
    },
    "symptom": {
      "ask": "what fails, on which device and app version"
    },
    "today": {
      "context": "today"
    }
  },
  "drive": 0.7,
  "weight": 1,
  "role": "start",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "app crashes",
      "fix the mobile app",
      "mobile bug",
      "android bug",
      "ios bug",
      "the app is broken"
    ],
    "ar": [
      "التطبيق يتوقف",
      "مشكلة في التطبيق",
      "أصلح التطبيق",
      "التطبيق لا يعمل",
      "التطبيق معطل"
    ]
  },
  "next": ["tech.mobile.release", "tech.repo.check"]
}
---

## Task
Fix the {{platform}} app of {{repo}}: {{symptom}}.

## Context
- Repo: {{repo}}
- Platform: {{platform}}
- What fails: {{symptom}}
- Today: {{today}}

## References
- The app mirrors the web: a fix usually belongs in the web page the app shows, not in the shell.
- The stack floor: https://github.com/databayt/kun/blob/main/docs/STACK.md

## Constraints
- Reproduce on the platform named (device or emulator) before changing code.
- Fix the web side when the bug is there; touch the native shell only when the cause is in it.
- No release from this order: a new build to a store waits for the owner's yes.

## Deliverable
- The root cause and the fix on main with Refs #N, shown working on the platform named (a screenshot or a short recording).

Done when: the symptom no longer reproduces on the platform named and the fix is on main with its evidence.
