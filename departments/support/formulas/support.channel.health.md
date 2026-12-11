---
{
  "id": "support.channel.health",
  "label": {
    "en": "Channel health",
    "ar": "صحة القنوات"
  },
  "icon": "Activity",
  "when": {
    "intent": "check the health of every support door and its latest messages"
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
    "support_doc_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/docs/support.mdx"
    }
  },
  "data": "private",
  "drive": 0.6,
  "weight": 2,
  "role": "next",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "channel health",
      "door health",
      "are the channels up",
      "chatbot threads today",
      "latest messages by channel"
    ],
    "ar": [
      "صحة القنوات",
      "صحة الأبواب",
      "رسائل الشات بوت اليوم",
      "آخر الرسائل في القنوات",
      "هل القنوات تعمل"
    ]
  },
  "next": ["support.group.read", "support.desk.review"]
}
---

## Task
Report the health of every support door of school {{school}} and the latest messages that came through each, in one table.

## Context
- School: {{school}}; its config is the file of that name in scripts/support/schools. One school per run.
- The doors: the WhatsApp groups and DMs, the chatbot threads, the report dialog, the help center.
- Health lives in ~/.claude/state/support/health.json; a door switched off in the $support switches says so, it is not a failure.
- Today: {{today}}

## References
- Follow the school-support skill: reading the groups and the ledger.
- The support department: {{support_doc_url}}

## Constraints
- Read-only: this run sends nothing and writes nothing to production.
- No message text, names, phone numbers or PINs go into this repo, an issue or a note; a case is named by its case id.

## Deliverable
- One table: door, state (live, off, failing), last message time, messages today, and the reason when it is not live.
- One line for the owner: which door needs a person first.

Done when: the table lists every door with its state and last message time, and one line names the door that needs a person first.
