---
{
  "id": "tech.desktop.release",
  "label": {
    "en": "Release the Kun app",
    "ar": "أصدر تطبيق كن"
  },
  "icon": "PackageCheck",
  "when": {
    "intent": "a new build of the Machine desktop app is due"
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
    "version": {
      "ask": "the version to ship, or next"
    },
    "today": {
      "context": "today"
    }
  },
  "drive": 0.5,
  "weight": 1,
  "role": "next",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "release the kun app",
      "machine release",
      "new desktop build",
      "ship the machine app",
      "tauri release"
    ],
    "ar": [
      "إصدار تطبيق كن",
      "نسخة جديدة من تطبيق الجهاز",
      "ابن تطبيق سطح المكتب",
      "أصدر تطبيق الجهاز"
    ]
  },
  "next": ["tech.desktop.review", "tech.infra.watch"]
}
---

## Task
Prepare the {{version}} release of the Machine desktop app in {{repo}}: tests green, build signed, notes written.

## Context
- Repo: {{repo}} (Rust + Tauri 2)
- Version: {{version}}
- Today: {{today}}

## References
- The rust agent: `.claude/agents/rust.md`
- The check skill: `~/.claude/skills/check/SKILL.md`
- Open Machine issues for the release scope

## Constraints
- Run cargo test in src-tauri and the front-end checks first; a red check blocks the release.
- Keep the stable signing certificate; never create a new one.
- Publishing the release and any update that reaches teammates waits for the owner's yes, because it reaches every teammate's machine.

## Deliverable
- The checks that passed, the build artifacts per platform and the release notes.
- The one line the owner runs to publish, then the release watched after it goes out.

Done when: the checks are green, the signed build artifacts exist per platform, the notes are written and the one publish line is handed over.

Stops at: the owner's yes before the release is published.
