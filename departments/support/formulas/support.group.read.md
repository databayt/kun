---
{
  "id": "support.group.read",
  "label": {
    "en": "Read the school groups",
    "ar": "اقرأ مجموعات المدرسة"
  },
  "icon": "MessagesSquare",
  "when": {
    "intent": "read a school's WhatsApp groups and list the new cases"
  },
  "route": "do",
  "subs": ["desk"],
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
  "drive": 0.8,
  "weight": 2,
  "role": "next",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "read the school groups",
      "read the groups",
      "read the whatsapp groups",
      "new cases",
      "school groups",
      "what is new in the groups"
    ],
    "ar": [
      "اقرأ مجموعات المدرسة",
      "اقرأ المجموعات",
      "اقرأ مجموعات واتساب",
      "الحالات الجديدة",
      "مجموعات المدرسة",
      "ما الجديد في المجموعات"
    ]
  },
  "next": ["support.case.diagnose", "support.intake.classify", "support.case.reply"]
}
---

## Task
Read the WhatsApp groups of school {{school}} since the last run and list the new cases in one numbered table, by priority.

## Context
- School: {{school}}; its config is the file of that name in scripts/support/schools. One school per run.
- Read-only chats stay read-only; only the reply chat may ever receive a message, and not in this run.
- Today: {{today}}

## References
- Follow the school-support skill: reading the groups and voice notes, then triage.
- The support department: {{support_doc_url}}

## Constraints
- Use the school-support skill. This run reads and sorts; it sends nothing and writes nothing to production.
- No message text, names, phone numbers or PINs go into this repo, an issue or a note; a case is named by its case id.
- A school that is down is P0 and goes first.

## Deliverable
- The table: case id, kind (login, mic and camera, accounts, timetable, other), priority, and whether the knowledge base already has an answer.
- One line for the owner: what needs a decision first.

Done when: every new case is in the table with its kind, priority and knowledge-base answer, and the one line for the owner is written.
