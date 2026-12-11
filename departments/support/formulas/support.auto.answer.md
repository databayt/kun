---
{
  "id": "support.auto.answer",
  "label": {
    "en": "Answer without a person",
    "ar": "رد بلا شخص"
  },
  "icon": "ShieldCheck",
  "when": {
    "intent": "decide whether a reply may be sent without a person"
  },
  "route": "plan",
  "subs": [
    "desk"
  ],
  "gate": null,
  "slots": {
    "school": {
      "choice": [
        "alabidae"
      ],
      "default": "alabidae"
    },
    "today": {
      "context": "today"
    },
    "case_id": {
      "ask": "the case id from the support ledger (no names or numbers)"
    },
    "support_doc_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/docs/support.mdx"
    }
  },
  "data": "private",
  "drive": 0.4,
  "weight": 2,
  "role": "waiting",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "auto answer",
      "answer without a person",
      "may this be sent automatically",
      "auto reply gate"
    ],
    "ar": [
      "رد تلقائي",
      "رد بلا شخص",
      "هل يرسل الرد تلقائياً",
      "بوابة الرد التلقائي"
    ]
  },
  "next": ["support.ledger.log", "support.case.reply"]
}
---

## Task
Decide whether the reply to case {{case_id}} of school {{school}} may be sent without a person. This is the decision record; it sends nothing itself.

## Context
- The switches are `$support.auto` in .claude/engine.json: enabled (off until the bench passes and the owner flips it), minScore, kbOnly, chat, quietHours.
- Today: {{today}}

## References
- Follow the school-support skill: the ledger, the knowledge base, the send gate.
- The support department: {{support_doc_url}}

## Constraints
- A reply may go without a person only when all of these hold: auto is enabled; the case kind is guide; the answer is a LIVE knowledge-base entry (kbOnly); the latest bench score is at least minScore; the time is outside quietHours; and the target is the reply chat only (chat 6), never a DM or another group.
- If any condition fails, the reply is held at the send gate for the owner's yes, as before. Say which condition failed.
- A send goes through scripts/support/send.mjs unchanged, and is logged in the ledger with by:"auto". Nothing else may send.
- No names, numbers or message text outside the ticket.

## Deliverable
- The decision: auto or held, with the six conditions each marked pass or fail.
- When auto: the ledger line to write (case id, entry id, score, by:"auto"). When held: the draft for the owner.

Done when: the decision is stated as auto or held, with each of the six conditions marked pass or fail.

Stops at: the owner's yes on any reply that is held.
