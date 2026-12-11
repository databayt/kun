---
{
  "id": "video.capture.stale",
  "label": {
    "en": "Stale recordings",
    "ar": "تسجيلات قديمة"
  },
  "icon": "History",
  "when": {
    "intent": "list the product flows whose recording is older than the code that changed after it"
  },
  "route": "plan",
  "subs": [
    "capture"
  ],
  "gate": null,
  "slots": {
    "login": {
      "context": "login"
    },
    "today": {
      "context": "today"
    },
    "scope_repo": {
      "choice": [
        "hogwarts",
        "mkan",
        "kun"
      ],
      "default": "hogwarts"
    }
  },
  "drive": 0.4,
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
      "stale recordings",
      "recordings out of date",
      "which flows need a re-record",
      "stale footage",
      "flows with old recordings"
    ],
    "ar": [
      "تسجيلات قديمة",
      "تسجيلات تحتاج إعادة",
      "أي تدفق يحتاج إعادة تسجيل",
      "لقطات قديمة"
    ]
  },
  "next": [
    "video.order.capture",
    "video.stage.assets"
  ],
  "model": "sonnet",
  "effort": "medium"
}
---

## Task
List the flows of {{scope_repo}} whose recording is out of date, so {{login}} re-records the ones a film is about to use and no film shows a screen that no longer looks like the product.

## Context
- Today: {{today}}
- A flow is stale when the source it was recorded from (its `paths`, else its block) has commits after the sha filed with the recording. The library is `~/media/<repo>/<flow>/` and its `manifest.json`.
- Entries whose file is gone are dead entries, reported apart from stale footage.

## References
- The report: `bash ~/.claude/scripts/record.sh stale {{scope_repo}}` (`-v` lists the changed files, `--flows` prints bare names)
- The recording skill and its library rules: `.claude/skills/record/SKILL.md`
- The order that re-records one flow: `video.order.capture`

## Constraints
- Read only: do not run `--prune` or record anything, because pruning deletes manifest entries and a take needs a person at the screen.
- Name flows, never accounts or people, because this repo is public.

## Deliverable
- One line per stale flow: flow · commits since capture · the film that uses it, when one does.
- One line: dead entries, and the flow to re-record first.

Done when: every stale flow of {{scope_repo}} is listed with its commit count, or the reply says plainly that none is stale, and dead entries are counted.
