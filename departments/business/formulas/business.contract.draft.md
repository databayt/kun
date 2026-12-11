---
{
  "id": "business.contract.draft",
  "label": {
    "en": "Draft a contract",
    "ar": "اكتب مسودة عقد"
  },
  "icon": "FileSignature",
  "when": {
    "intent": "a contract or agreement needs a first draft"
  },
  "route": "plan",
  "subs": [
    "vision"
  ],
  "gate": null,
  "slots": {
    "party": {
      "ask": "who the contract is with (a school, a rep or a vendor)"
    },
    "kind": {
      "choice": [
        "school",
        "sales-rep",
        "vendor",
        "other"
      ],
      "default": "school"
    },
    "today": {
      "context": "today"
    }
  },
  "drive": 0.5,
  "weight": 1,
  "role": "next",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "draft a contract",
      "write the agreement",
      "contract for a school",
      "commission agreement",
      "license terms"
    ],
    "ar": [
      "اكتب عقداً",
      "مسودة اتفاقية",
      "عقد لمدرسة",
      "اتفاقية العمولة",
      "شروط الترخيص"
    ]
  },
  "next": [
    "business.decision.record"
  ]
}
---

## Task
Draft a {{kind}} contract with {{party}} from the approved terms.

## Context
- Party: {{party}}
- Kind: {{kind}}
- Today: {{today}}

## References
- The approved price and terms: `~/.claude/skills/pricing/SKILL.md`
- Past decisions: `~/.claude/skills/decide/SKILL.md`
- The entity and licensing facts in the company memory

## Constraints
- Terms and prices only from approved sources; never invent a clause, a discount or a date.
- A draft only: signing and sending wait for the founder or the CEO.
- A change to the terms themselves is a /decide first.

## Deliverable
- The draft in Arabic with an English mirror, with every open point marked.
- The decision or approval still needed before it is signed.

Done when: the Arabic draft with its English mirror exists, every open point is marked and the approval still needed is named.
Stops at: the founder's or the CEO's yes before anything is signed or sent.
