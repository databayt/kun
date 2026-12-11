---
{
  "id": "rnd.engine.sweep",
  "label": {
    "en": "What is new?",
    "ar": "ما الجديد؟"
  },
  "icon": "Sparkles",
  "when": {
    "intent": "a release sweep of Anthropic and the stack is due"
  },
  "route": "plan",
  "gate": null,
  "slots": {
    "repo": {
      "context": "repo",
      "default": "kun"
    },
    "today": {
      "context": "today"
    }
  },
  "drive": 0.8,
  "weight": 1,
  "role": "next",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "what's new",
      "release sweep",
      "sync self",
      "refresh the engine"
    ],
    "ar": [
      "ما الجديد",
      "مسح الإصدارات",
      "حدّث المحرك"
    ]
  },
  "next": [
    "rnd.benchmark.sync",
    "rnd.scores.read"
  ]
}
---

## Task
Sweep the latest Anthropic and stack releases against the engine and list what to adopt now.

## Context
- Repo: {{repo}}
- Today: {{today}}

## References
- The sync skill: `~/.claude/skills/sync/SKILL.md`
- Stack floor: https://github.com/databayt/kun/blob/main/docs/STACK.md

## Constraints
- Read-only: propose, adopt nothing.
- Every item cites the release note it came from.

## Deliverable
A short list: adopt now, propose, ignore, each with its source.

Done when: the reply holds the adopt-now, propose and ignore lists, each item citing the release note it came from.
