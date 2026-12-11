---
{
  "id": "tech.quality.url",
  "label": {
    "en": "Check one URL",
    "ar": "افحص رابطًا واحدًا"
  },
  "icon": "ScanSearch",
  "when": {
    "intent": "one page on a product needs a quality pass before a demo or handoff"
  },
  "route": "plan",
  "subs": [
    "quality"
  ],
  "gate": null,
  "slots": {
    "repo": {
      "context": "repo",
      "default": "hogwarts"
    },
    "url": {
      "ask": "the route to check, starting with /"
    },
    "env": {
      "choice": [
        "production",
        "staging"
      ],
      "default": "production"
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
      "check this url",
      "verify this page",
      "run the niche checks",
      "page quality pass",
      "is this url clean"
    ],
    "ar": [
      "افحص هذا الرابط",
      "تحقق من هذه الصفحة",
      "شغّل فحوص الصفحة",
      "فحص جودة صفحة",
      "فحص رابط واحد"
    ]
  },
  "next": [
    "tech.web.fix",
    "tech.quality.run"
  ]
}
---

## Task
Run the per-URL quality checks on {{url}} of {{repo}} ({{env}}), so the page is safe to show and each defect has a place to be fixed.

## Context
- Repo: {{repo}} · route: {{url}} · environment: {{env}}
- Today: {{today}}
- A route starting with / is URL mode; a whole block is `tech.quality.run`.

## References
- The handover skill, URL mode: `.claude/skills/handover/SKILL.md`
- The quality agent that owns the niche keywords: `.claude/agents/quality.md`

## Constraints
- Use the headless browser and open no window, because a page flying across the screen interrupts the owner.
- Report only: apply no fix unless the person asks, because the fix is `tech.web.fix` and carries its own check.
- Never sign in with a real user's account, because a quality pass must not touch a person's data.

## Deliverable
- A table of the checks with pass or fail and the evidence for each failure.
- Each failure with the formula that fixes it.

Done when: every check has a verdict with evidence and each failure names its next step.
