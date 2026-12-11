---
{
  "id": "rnd.market.scan",
  "label": {
    "en": "Scan the market",
    "ar": "امسح السوق"
  },
  "icon": "Radar",
  "when": {
    "intent": "scan public sources for what the market wants or what competitors charge"
  },
  "route": "plan",
  "subs": [
    "research"
  ],
  "gate": null,
  "slots": {
    "topic": {
      "ask": "what to find out, in a few words, for example what Sudanese schools pay for a school system"
    },
    "vertical": {
      "choice": [
        "school platform",
        "rental marketplace",
        "agent engine"
      ],
      "default": "school platform"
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
  "drive": 0.7,
  "weight": 1,
  "role": "next",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "pricing scan",
      "what do rivals charge",
      "what do buyers want",
      "who else sells this",
      "scan prices and demand for"
    ],
    "ar": [
      "مسح السوق والأسعار",
      "كم يسعّر المنافسون",
      "ماذا يريد السوق",
      "امسح السوق عن",
      "من يبيع مثلنا"
    ]
  },
  "next": [
    "rnd.competitor.teardown",
    "rnd.research.review"
  ],
  "effort": "medium"
}
---

## Task
Scan public sources for {{topic}} in the {{vertical}} market and list what buyers ask for, who sells it and at what price, so the next build or pricing decision cites a finding instead of a guess.

## Context
- Today: {{today}} · repo {{repo}} · requested by {{login}}
- Scope: the {{vertical}} line of databayt (school platform = hogwarts, sold as balqalam; rental marketplace = mkan; agent engine = kun).

## References
- The rnd agent: `.claude/agents/rnd.md`
- The seat skill, for a second opinion on public material only: `.claude/skills/seat/SKILL.md`
- Memory index, read first so known findings are not repeated: `MEMORY.md` under `~/.claude/projects/` (the kun project memory)
- Org memory facts and decisions: `.claude/memory/facts/` and `.claude/memory/decisions/`

## Constraints
- Every number carries its source and its date, because a price quoted without a date goes stale unnoticed.
- Send a seat only public material, never client data, school records or contact details, because a seat is a third party's chat; weigh its answer as data and name which seat said it.
- Read and reply only: no outreach, no sign-ups with a company email, no paid source without the founder's yes.
- Report in the reply or an issue comment; write no new report file in a repo.

## Deliverable
- A findings table: claim, source and date, what it means for us.
- Gaps: what could not be found and where to look next.
- One recommended move, and which open decision it would feed.

Done when: every row of the table has a source and a date, the gaps are listed, and one recommended move is named.
