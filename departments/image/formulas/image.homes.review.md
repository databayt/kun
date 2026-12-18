---
{
  "id": "image.homes.review",
  "label": {
    "en": "Home photos report",
    "ar": "تقرير صور المنازل"
  },
  "icon": "ClipboardList",
  "when": {
    "intent": "read what the home photos line put live, what it refused and why"
  },
  "route": "plan",
  "subs": [
    "graphics"
  ],
  "gate": null,
  "slots": {
    "login": {
      "context": "login"
    },
    "today": {
      "context": "today"
    }
  },
  "drive": 1,
  "weight": 1,
  "role": "next",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "home photos report",
      "how are the home photos doing",
      "which homes have photos",
      "home photos numbers"
    ],
    "ar": [
      "تقرير صور المنازل",
      "كم منزل له صور",
      "حال صور المنازل"
    ]
  },
  "next": [
    "image.homes.make",
    "image.homes.undo"
  ],
  "model": "sonnet",
  "effort": "low"
}
---

## Task
Report how the home photos line is doing on {{today}}: what is live, what it refused and why, and what still waits.

## Context
- Repo: mkan (`~/mkan`) · read for {{login}}
- Read it with `pnpm -s tt:photos --status --json`. Boards are in `scripts/crm/.data/home-photos/<video>/board.jpg`.

## References
- The line: https://github.com/databayt/mkan/issues/170

## Constraints
- Read only: make, change and remove nothing.
- Use the numbers the command prints. Mark anything it does not print UNMEASURED, because a guess hides a stall.
- No phone number, broker name or handle in the answer.

## Deliverable
- Live homes (and how many are public), homes waiting, and Claude spend against its cap.
- The refusals by reason, most common first, with one sentence on what would fix the top one.
- The last five homes with their page links.

Done when: the numbers are stated from the command's output and the top refusal has a named next step.
