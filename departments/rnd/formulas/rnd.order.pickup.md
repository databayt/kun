---
{
  "id": "rnd.order.pickup",
  "label": {
    "en": "Start my research order",
    "ar": "ابدأ طلب البحث"
  },
  "icon": "Inbox",
  "when": {
    "intent": "a rnd work order is assigned to me",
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
    "memory_url": {
      "value": "https://github.com/databayt/kun/tree/main/.claude/memory"
    }
  },
  "drive": 0.9,
  "weight": 1,
  "role": "waiting",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "my research order",
      "start the research order",
      "my rnd task"
    ],
    "ar": [
      "طلب البحث",
      "ابدأ طلب البحث",
      "مهمة البحث"
    ]
  }
}
---

## Task
Do the rnd work order assigned to {{login}}: read it, claim it, do the work and reply on the issue.

## Context
- Assignee: {{login}}
- Order: {{issue_url}}
- Today: {{today}}

## References
- The order, in full: {{issue_url}}
- The org memory: {{memory_url}}

## Constraints
- Do only what the order says; if it is blocked, say so on the issue.
- Keep to the department's rules; nothing reaches a person without the owner's yes.

## Deliverable
- The work done as the order describes it, checked before you reply.
- Reply on this issue with one line for the next person: what you did, the gate now, what is left.

Done when: the work order is done as written and the issue carries the one-line reply, or the issue says what blocks it.
