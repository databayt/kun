---
{
  "id": "image.order.pickup",
  "label": {
    "en": "Start my image order",
    "ar": "ابدأ طلب الصور"
  },
  "icon": "Inbox",
  "when": {
    "intent": "a image work order is assigned to me",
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
    "brand_kit_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/media/brand-kit.json"
    }
  },
  "drive": 0.9,
  "weight": 1,
  "role": "waiting",
  "board": true,
  "record": "none",
  "next": ["image.lane.plan", "image.page.shoot"],
  "triggers": {
    "en": [
      "my image order",
      "start the image order",
      "my image task"
    ],
    "ar": [
      "طلب الصور",
      "ابدأ طلب الصور",
      "مهمة الصور"
    ]
  }
}
---

## Task
Do the image work order assigned to {{login}}: read it, claim it, do the work and reply on the issue.

## Context
- Assignee: {{login}}
- Order: {{issue_url}}
- Today: {{today}}

## References
- The order, in full: {{issue_url}}
- The brand kit: {{brand_kit_url}}

## Constraints
- Do only what the order says; if it is blocked, say so on the issue.
- Keep to the department's rules; nothing reaches a person without the owner's yes.

## Deliverable
- The work done as the order describes it, checked before you reply.
- Reply on this issue with one line for the next person: what you did, the gate now, what is left.

Done when: the work the order describes is done and checked, and the issue carries one reply line with what was done, the gate now and what is left.
Stops at: the owner's yes before anything reaches a person.
