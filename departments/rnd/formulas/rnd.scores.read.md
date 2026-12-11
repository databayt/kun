---
{
  "id": "rnd.scores.read",
  "label": {
    "en": "Engine scores",
    "ar": "درجات المحرك"
  },
  "icon": "LineChart",
  "when": {
    "intent": "read the exam and bench scores and their trend for this week"
  },
  "route": "plan",
  "subs": [
    "benchmark"
  ],
  "gate": null,
  "slots": {
    "login": {
      "context": "login"
    },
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
  "board": false,
  "record": "none",
  "due": {
    "weekdays": [
      0
    ]
  },
  "triggers": {
    "en": [
      "read the exam scores",
      "routing score trend",
      "how accurate is the routing now",
      "bench scores and exam trend",
      "exam tree for the engine"
    ],
    "ar": [
      "اقرأ درجات الامتحان",
      "اتجاه دقة التوجيه",
      "نتائج قياس المحرك",
      "شجرة الامتحان",
      "كيف دقة التوجيه الآن"
    ]
  },
  "next": [
    "rnd.benchmark.sync",
    "rnd.engine.sweep"
  ]
}
---

## Task
Read the engine's routing exam and bench scores for {{login}}, with their trend against the stored baseline and the sync tiers that are overdue, and name the one move that would raise the weakest layer.

## Context
- Today: {{today}} · repo {{repo}}
- Result number: the exam and bench score trend. Leading number: sync tiers overdue (each tier's stamp in `engine.json` plus its `cadence_days`).
- This is the benchmark line of the weekly rnd review, read on Sunday. Running the full bench dispatch costs about 2.8 million subagent tokens, so this formula reads and does not re-run it.

## References
- The exam tree: `node .claude/scripts/exam.mjs tree` (deterministic, zero tokens) and its stored baselines in `.claude/memory/unit-scores.json`
- The bench score file: `.claude/memory/skill-scores.json`
- The bench skill, for a fresh run: `.claude/skills/bench/SKILL.md`
- Sync stamps and cadence: `.claude/engine.json` (`sync`, `sync.cadence_days`)

## Constraints
- Read the layers apart (department, match, board) and report a failing leaf, never one averaged number, because an average hides the unit that broke.
- Compare with the stored baseline before calling a change; never save or overwrite a baseline here.
- A fresh bench run waits for the founder's yes because of its token cost; propose it, do not start it.

## Deliverable
- The score table: unit, layer, now, baseline, change; failing leaves first.
- The sync tiers with stamp, due date and days overdue.
- One move for the weakest layer, and whether a fresh bench run is worth proposing.

Done when: the table covers every layer of the tree with its baseline, the overdue tiers are listed with days overdue, and one move is named.
