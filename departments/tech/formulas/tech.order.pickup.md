---
{
  "id": "tech.order.pickup",
  "label": {
    "en": "Start my tech order",
    "ar": "ابدأ طلب التقنية"
  },
  "icon": "Inbox",
  "when": {
    "intent": "a tech work order is assigned to me",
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
    "stack_doc_url": {
      "value": "https://github.com/databayt/kun/blob/main/docs/STACK.md"
    }
  },
  "drive": 0.9,
  "weight": 1,
  "role": "waiting",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "my tech order",
      "start the tech order",
      "my engineering task"
    ],
    "ar": [
      "طلب التقنية",
      "ابدأ طلب التقنية",
      "مهمة التقنية"
    ]
  },
  "next": ["tech.repo.check", "tech.web.release"]
}
---

## Task
Do the tech work order assigned to {{login}}: read it, claim it, do the work and reply on the issue.

## Context
- Assignee: {{login}}
- Order: {{issue_url}}
- Today: {{today}}

## References
- The order, in full: {{issue_url}}
- The stack and security floor: {{stack_doc_url}}

## Constraints
- Do only what the order says; if it is blocked, say so on the issue.
- Keep to the department's rules; nothing reaches a person without the owner's yes, because a message sent to a customer cannot be recalled.

## Deliverable
- The work done as the order describes it, checked before you reply.
- Reply on this issue with one line for the next person: what you did, the gate now, what is left.

Done when: the work the order describes is done and the issue carries the one-line reply.
