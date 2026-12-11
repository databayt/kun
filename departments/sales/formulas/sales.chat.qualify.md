---
{
  "id": "sales.chat.qualify",
  "label": {
    "en": "Qualify a conversation",
    "ar": "أهّل المحادثة"
  },
  "icon": "ListChecks",
  "when": {
    "intent": "qualify a whole school conversation against the funnel's gates"
  },
  "route": "plan",
  "subs": [
    "chat"
  ],
  "gate": null,
  "slots": {
    "record_id": {
      "ask": "the CRM record id of the school whose conversation to qualify"
    },
    "login": {
      "context": "login"
    },
    "today": {
      "context": "today"
    },
    "funnel_doc_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/docs/funnel.mdx"
    }
  },
  "drive": 0.9,
  "weight": 2,
  "role": "next",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "qualify this conversation",
      "is this chat qualified",
      "check the qualification gates",
      "what is missing to qualify",
      "qualification facts missing"
    ],
    "ar": [
      "هل المدرسة مؤهلة للعرض",
      "ما الناقص لتأهيل المدرسة",
      "بيانات التأهيل الناقصة",
      "افحص تأهيل المدرسة"
    ]
  },
  "next": [
    "sales.quote.school",
    "sales.chat.takeover"
  ]
}
---

## Task
Qualify the whole conversation with CRM record {{record_id}} for {{login}}: which of the funnel's facts are known, which are missing, and the one question that would move the school to qualified. Draft only; send nothing.

## Context
- Today: {{today}}
- The facts an invoice needs: who decides, student count, country, curriculum, current system, term start and a reachable channel. A school is qualified when it has them and has said it wants to see the product.
- `sales.lead.qualify` judges a single reply; this one judges the conversation so far.

## References
- The funnel skill, the gate spine (section 2): `~/.claude/skills/funnel/SKILL.md`
- The gates and the stall clock: {{funnel_doc_url}}

## Constraints
- Read the whole chat and the CRM record before judging. A fact is known only when the school said it; mark an inference as one.
- Ask one question per message, because the funnel's gates are built on one question each.
- Move a gate only when the facts support it, because an early move inflates the funnel numbers; the write is a dry run first and waits for {{login}}'s yes.
- No contact details or personal data outside the CRM.

## Deliverable
- A table: fact · known or missing · where the school said it.
- The gate now and the gate it would move to.
- The one question to ask, Arabic first, marked DRAFT: not sent.

Done when: every fact is marked known or missing, the gate move is stated, and the question is drafted; nothing is logged or sent.
Stops at: the owner's yes before the gate moves or the question is sent.
