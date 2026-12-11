---
{
  "id": "image.graphics.review",
  "label": {
    "en": "Graphics numbers",
    "ar": "أرقام التصميم"
  },
  "icon": "ClipboardList",
  "when": {
    "intent": "read the graphics sub's two numbers: packs approved and drafts waiting for slides"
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
  "drive": 0.5,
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
      "graphics numbers",
      "graphics review",
      "how are the graphics doing",
      "packs approved so far"
    ],
    "ar": [
      "أرقام التصميم",
      "مراجعة التصميم",
      "كيف حال التصميم",
      "الحزم المعتمدة حتى الآن"
    ]
  },
  "next": [
    "image.slides.render",
    "image.pack.make"
  ],
  "model": "sonnet",
  "effort": "low"
}
---

## Task
Read the graphics sub's two numbers for {{today}}: packs approved and drafts waiting for slides, and say which one is stuck, so the next hour goes to the one that holds up a post.

## Context
- Today: {{today}} · read for {{login}}
- Drafts waiting for slides: answered drafts with no media. Count them per brand with `node scripts/social-drafts.mjs waiting --brand <id> --limit 50`, or read `waitingCopyOnly` from the stock endpoint `scripts/refill-queue.sh` calls.
- Packs approved: closed issues of the image department whose last comment records an approval. No other place holds it, so say UNMEASURED when none is found.
- Listing-photo mastering for mkan runs on its own queue: read its state with `pnpm master:status` in the mkan repo.

## References
- The weekly refill and its stock numbers: `scripts/refill-queue.sh` and `.claude/skills/carousel/SKILL.md`
- The department's issues: `gh issue list --repo databayt/kun --label dept:image --state all`

## Constraints
- Read only: generate, render and send nothing, because this is a count and a render spends the seat's window.
- Mark a number UNMEASURED with the reason instead of estimating it, because a guessed count hides the stall.
- No names of people, schools or clients in the answer.

## Deliverable
- Three lines: packs approved (a number or UNMEASURED), drafts waiting for slides per brand, mastering runs that are stalled.
- The one that is stuck, and the formula to run next.

Done when: both numbers are stated with their source or marked UNMEASURED with the reason, and the stuck one names its next formula.
