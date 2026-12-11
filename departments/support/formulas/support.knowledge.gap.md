---
{
  "id": "support.knowledge.gap",
  "label": {
    "en": "Knowledge gaps",
    "ar": "فجوات المعرفة"
  },
  "icon": "SearchX",
  "when": {
    "intent": "find the questions the knowledge base cannot answer yet"
  },
  "route": "plan",
  "subs": [
    "knowledge"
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
      "knowledge gaps",
      "questions without an answer",
      "which question has no answer",
      "what is missing in the kb",
      "unanswered questions"
    ],
    "ar": [
      "فجوات المعرفة",
      "أي سؤال بلا جواب",
      "أسئلة بلا إجابة",
      "ما الناقص في قاعدة المعرفة",
      "أسئلة لا نملك جوابها"
    ]
  },
  "next": ["support.kb.record", "support.knowledge.video"]
}
---

## Task
List the questions of school {{school}} that the knowledge base cannot answer yet, ranked by how often they came back.

## Context
- School: {{school}}; one school per run.
- A gap is a case whose search of the knowledge base found no live entry, or only a draft or a stale one.
- Today: {{today}}

## References
- Follow the school-support skill: the ledger and the knowledge base.
- The support department: {{support_doc_url}}

## Constraints
- Read-only: record no entry in this run; each gap leaves through support.kb.record or support.knowledge.video.
- A case is named by its case id only; no names, numbers or message text.

## Deliverable
- A numbered table: gap (one line, no personal data), kind, how many cases, best next step (record an answer, write a guide, or film a clip).
- One question to the owner: which gaps to close first.

Done when: the gap table is ranked by case count with a next step for each gap, and the question to the owner names which to close first.
