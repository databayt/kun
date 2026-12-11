---
{
  "id": "marketing.order.pickup",
  "label": {
    "en": "Start my work order",
    "ar": "ابدأ طلب العمل"
  },
  "icon": "Inbox",
  "when": {
    "intent": "a marketing work order is assigned to me",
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
    "social_doc_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/docs/social/index.mdx"
    }
  },
  "data": "own",
  "drive": 0.8,
  "weight": 1,
  "role": "waiting",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "my work order",
      "start my work order",
      "start the work order",
      "my task",
      "my order"
    ],
    "ar": [
      "طلب العمل",
      "ابدأ طلب العمل",
      "مهمتي",
      "طلبي",
      "ابدأ مهمتي"
    ]
  },
  "next": []
}
---

## Task
Do the work order assigned to {{login}}: read it, claim it, do what it asks, log the result and reply on the issue.

## Context
- Assignee: {{login}}
- Order: {{issue_url}}
- Today: {{today}}

## References
- The order, in full: {{issue_url}}
- The social system: {{social_doc_url}}

## Constraints
- Do only what the order says; if it is blocked, say so on the issue.
- No names, numbers or personal data on the issue; they stay where the department keeps them.
- Anything addressed to a person is a draft that waits for the owner's explicit yes.

## Deliverable
- The result logged where the order says.
- Reply on this issue with one line for the next person: what you did, where it stands, what is left.

Done when: the result of the work order is logged where the order says, and the issue holds one reply with what was done, where it stands and what is left.
