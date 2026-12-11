---
{
  "id": "rnd.competitor.teardown",
  "label": {
    "en": "Take a competitor apart",
    "ar": "فكّك ميزة منافس"
  },
  "icon": "Search",
  "when": {
    "intent": "take apart how a competitor builds one feature, with evidence"
  },
  "route": "do",
  "subs": [
    "research"
  ],
  "gate": null,
  "slots": {
    "target": {
      "ask": "the competitor's public page, a .har file or an app folder"
    },
    "feature": {
      "ask": "the one feature to take apart, in a few words"
    },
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
  "drive": 0.6,
  "weight": 1,
  "role": "next",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "how does a rival do this",
      "take apart a rival's feature",
      "what requests does the rival app make",
      "inspect this har file",
      "rival feature evidence"
    ],
    "ar": [
      "هندسة عكسية لمنافس",
      "كيف يبني المنافس",
      "طلبات المنافس",
      "افحص ملف har",
      "دليل ميزة المنافس"
    ]
  },
  "next": [
    "rnd.market.scan",
    "rnd.idea.capture"
  ],
  "effort": "medium"
}
---

## Task
Take apart how {{target}} builds {{feature}}, and state what it does, what we could do differently and what stays unknown, so {{login}} can decide whether it belongs on our roadmap or in our pricing.

## Context
- Today: {{today}} · repo {{repo}}
- Target: {{target}} · feature: {{feature}}
- A teardown answers how another product works (requests, routes, API shape), not how it looks; copying a screen is a different job.

## References
- The reverse skill: `.claude/skills/reverse/SKILL.md` (its runner is `.claude/skills/reverse/scripts/rea.sh`; evidence lands in `.claude/handoff/reverse/<slug>/`)
- The rnd agent: `.claude/agents/rnd.md`
- Memory index, to read before researching a competitor we may already know: `MEMORY.md` under `~/.claude/projects/` (the kun project memory)

## Constraints
- Use the public lane (a clean browser, a `.har` file or an app folder) because the evidence has to be reproducible; a logged-in page needs the founder's own account and his yes first.
- Every finding names the evidence file it came from and every gap is listed as unknown, because an unsourced claim cannot back a decision.
- Do not contact the competitor or its users: contacting people is sales work, not research.
- Report in the issue or the reply; write no new report file in a repo.

## Deliverable
- The feature in a short table: step, request or route, what it returns, evidence file.
- What we could do differently, and the stated unknowns.
- One recommended move: build, price against it, or ignore, with the reason.

Done when: the reply or issue comment lists every finding with its evidence file and the unknowns, and ends with the one recommended move.
