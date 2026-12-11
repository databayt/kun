---
{
  "id": "business.order.pickup",
  "label": {
    "en": "Start my business order",
    "ar": "ابدأ طلب الأعمال"
  },
  "icon": "Inbox",
  "when": {
    "intent": "a business work order is assigned to me",
    "assigned": true
  },
  "route": "do",
  "gate": null,
  "slots": {
    "login": {
      "context": "login"
    },
    "issue_url": {
      "ask": "the link of the work order issue"
    },
    "today": {
      "context": "today"
    },
    "canon_url": {
      "value": "https://github.com/databayt/kun/blob/main/docs/CANON.md"
    }
  },
  "drive": 0.9,
  "weight": 1,
  "role": "waiting",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "my business order",
      "start the business order",
      "my desk task"
    ],
    "ar": [
      "طلب الأعمال",
      "ابدأ طلب الأعمال",
      "مهمة المكتب"
    ]
  }
}
---

## Task
Do the business work order assigned to {{login}}: read it, claim it, do the work and reply on the issue.

## Context
- Assignee: {{login}}
- Order: {{issue_url}}
- Today: {{today}}

## References
- The order, in full: {{issue_url}}
- The CEO canon: {{canon_url}}

## Constraints
- Do only what the order says; if it is blocked, say so on the issue.
- Keep to the department's rules; nothing reaches a person without the owner's yes.

## Deliverable
- The work done as the order describes it, checked before you reply.
- Reply on this issue with one line for the next person: what you did, the gate now, what is left.

Done when: the work the order describes is done and the reply on the issue states what was done, the gate now and what is left.
