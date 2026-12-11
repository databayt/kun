---
{
  "id": "ceo.call.decide",
  "label": {
    "en": "Decide a call",
    "ar": "اتخذ قراراً"
  },
  "icon": "Scale",
  "when": {
    "intent": "a decision touches more than one department and needs options, a principle and a recommendation"
  },
  "route": "plan",
  "gate": null,
  "slots": {
    "question": {
      "ask": "the decision in one line, and which departments it touches"
    },
    "kind": {
      "choice": [
        "reversible",
        "one-way"
      ],
      "default": "reversible"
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
      "a call across departments",
      "yes or no across departments",
      "cross-department decision",
      "which department wins this"
    ],
    "ar": [
      "قرار يمس أكثر من قسم",
      "نعم أم لا بين الأقسام",
      "قرار مشترك بين الأقسام",
      "أي قسم يُقدَّم في هذا"
    ]
  },
  "next": [
    "business.decision.record"
  ]
}
---

## Task
Lay out the call on {{question}} so the person can say yes or no today: the options, the one canon principle that bears on it, and a recommendation that moves active paying schools.

## Context
- Question: {{question}} · Kind: {{kind}} · Today: {{today}}
- The person makes the call; this formula prepares it and does not decide for them.
- Cash flow first: when two options tie, the one closer to revenue wins.

## References
- The canon skill, one principle and one operating move: `~/.claude/skills/canon/SKILL.md` and `docs/CANON.md`
- The premortem skill, for a one-way call: `~/.claude/skills/premortem/SKILL.md`
- The decision journal, for past calls on the same ground: `.claude/memory/decisions/`
- The recorder this hands to: `departments/business/formulas/business.decision.record.md`

## Constraints
- Give two or three options with the cost of each in departments' time, because a call that hides what it takes from each department gets reversed.
- For a one-way call, run the premortem and state the failure story in three lines, because an irreversible call is the one place it pays for itself.
- Name one principle by its number and one operating move, no more, because a list of books is not a recommendation.
- Anything that spends, hires, prices, signs or changes direction waits for the person; this formula only recommends.
- Keep amounts and names out of the text, because the repo is public.

## Deliverable
- The options, each with what it costs and which departments carry it.
- The principle and the operating move, with the recommendation and the one reason that decides it.
- The handoff: once the person decides, `business.decision.record` writes the entry.

Done when: the options, the principle number and one recommendation are on one page and the person's question has a yes or no waiting for them.
Stops at: the person's decision, before anything is recorded or acted on.
