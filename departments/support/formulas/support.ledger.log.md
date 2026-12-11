---
{
  "id": "support.ledger.log",
  "label": {
    "en": "Log the case",
    "ar": "سجّل الحالة في الدفتر"
  },
  "icon": "ScrollText",
  "when": {
    "intent": "log what happened on a case in the support ledger"
  },
  "route": "do",
  "gate": null,
  "slots": {
    "school": {
      "choice": [
        "alabidae"
      ],
      "default": "alabidae"
    },
    "case_id": {
      "ask": "the case id from the support ledger (no names or numbers)"
    },
    "outcome": {
      "ask": "what happened, in one line; no names, numbers or PINs"
    },
    "today": {
      "context": "today"
    }
  },
  "data": "private",
  "drive": 0.5,
  "weight": 1,
  "role": "next",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "log the case",
      "log the case in the ledger",
      "support ledger",
      "write to the ledger",
      "close the case",
      "record the outcome"
    ],
    "ar": [
      "سجّل الحالة في الدفتر",
      "سجل الحالة",
      "دفتر الدعم",
      "اكتب في الدفتر",
      "أغلق الحالة",
      "سجل النتيجة"
    ]
  },
  "next": ["support.kb.record", "support.desk.review"]
}
---

## Task
Log the outcome of case {{case_id}} for school {{school}} in the support ledger, so nothing about it lives only in this chat.

## Context
- School: {{school}}; case {{case_id}}.
- Outcome, as given: {{outcome}}
- Today: {{today}}

## References
- Follow the school-support skill: the ledger step and its tool.
- The support department: https://github.com/databayt/kun/blob/main/content/docs/support.mdx

## Constraints
- Use the school-support ledger tool; write the stage, the date and the outcome, nothing else.
- No names, numbers, PINs or message text in the ledger line.
- Do not mark a reply as sent; a send needs the owner's yes.

## Deliverable
- The ledger updated: stage (old to new), date, outcome.
- One line saying what is still open on the case.

Done when: the ledger line holds the stage change, the date and the outcome, and one line says what is still open on the case.
