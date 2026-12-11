---
{
  "id": "video.film.stalled",
  "label": {
    "en": "Films stalled",
    "ar": "أفلام عالقة"
  },
  "icon": "Hourglass",
  "when": {
    "intent": "list the films that wait for a person at a gate and what slows the line"
  },
  "route": "plan",
  "subs": [
    "production"
  ],
  "gate": null,
  "slots": {
    "login": {
      "context": "login"
    },
    "today": {
      "context": "today"
    },
    "repo": {
      "context": "repo",
      "default": "hogwarts"
    },
    "hours": {
      "choice": [
        "48",
        "24",
        "72"
      ],
      "default": "48"
    }
  },
  "drive": 0.6,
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
      "films stalled at a gate",
      "films waiting for a yes",
      "which films are stuck",
      "stuck films",
      "what holds the films"
    ],
    "ar": [
      "أفلام عالقة عند بوابة",
      "أفلام تنتظر موافقة",
      "أي فيلم متوقف",
      "ما الذي يوقف الأفلام"
    ]
  },
  "next": [
    "video.film.continue",
    "video.gate.script",
    "video.gate.look"
  ],
  "model": "sonnet",
  "effort": "medium"
}
---

## Task
List the films whose next move is a human gate that has waited more than {{hours}} hours, and what has slowed the line since the last look, so {{login}} knows which yes to give first and which film is closest to published.

## Context
- Today: {{today}} · repo {{repo}}
- A film is stalled when its next action is a gate (script, look, version or publish) that a person has not decided. The stalled view counts only gates, not stages still being worked.
- The friction log is each film's `09-quality/friction.md`: every line is something that slowed a film down. Unfiled lines are those not yet turned into an issue.

## References
- The view: `node ~/.claude/skills/produce/scripts/produce.mjs stalled --hours {{hours}} --json`
- The friction draft: `node ~/.claude/skills/produce/scripts/produce.mjs friction` (a draft; it files nothing without `--create`)
- The film list: `node ~/.claude/skills/produce/scripts/produce.mjs list --json`
- The line and its four gates: `.claude/skills/produce/SKILL.md`

## Constraints
- Take every number from the commands above, because the ledger is the only record of where a film stands.
- Read only: do not run `produce approve`, because every gate is a person's yes, and do not run `friction --create`, because it files an issue on GitHub and marks the lines filed.
- Show films by project ID only; leave client and school names out, because this repo is public.

## Deliverable
- A table: film ID · gate waiting · hours · the film issue · the formula that walks it (`video.gate.script`, `video.gate.look`, `video.gate.version` or `video.gate.publish`).
- One line: the oldest wait and who holds it (the department lead in `departments/team.json`).
- One line on friction: how many unfiled lines there are and the one that costs the most time.

Done when: every stalled film is in the table with its gate and hours, or the reply says plainly that none is stalled, and the unfiled friction count is stated.
