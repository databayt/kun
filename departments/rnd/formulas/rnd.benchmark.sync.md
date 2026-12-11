---
{
  "id": "rnd.benchmark.sync",
  "label": {
    "en": "Sync the engine",
    "ar": "حدّث المحرك"
  },
  "icon": "RefreshCw",
  "when": {
    "intent": "the engine needs checking against its own run evidence and upstream"
  },
  "route": "plan",
  "subs": [
    "benchmark"
  ],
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
  "drive": 0.7,
  "weight": 1,
  "role": "next",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "sync the engine",
      "sync self",
      "improve yourself",
      "engine health",
      "what should kun improve"
    ],
    "ar": [
      "حدّث المحرك",
      "حسّن نفسك",
      "صحة المحرك",
      "ماذا يحسّن كن"
    ]
  },
  "next": [
    "rnd.scores.read",
    "rnd.engine.sweep"
  ]
}
---

## Task
Check the engine's health and its run evidence, then adopt the safe fixes and propose the rest.

## Context
- Repo: {{repo}}
- Today: {{today}}

## References
- The sync skill: `~/.claude/skills/sync/SKILL.md`
- The health skill: `~/.claude/skills/health/SKILL.md`
- The bench skill: `~/.claude/skills/bench/SKILL.md`

## Constraints
- Adopt only mechanical wins; anything that changes behavior is proposed, not applied.
- Stamp the sync date only after the checks pass.
- No new paid usage; the subscription is the budget.

## Deliverable
- What was adopted, what is proposed and what was ignored, each with its evidence.
- The health result before and after.

Done when: the reply lists what was adopted, proposed and ignored with evidence, and states the health result before and after.
