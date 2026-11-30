---
{
  "id": "support.kb.record",
  "label": {
    "en": "Record the answer",
    "ar": "سجّل الإجابة في قاعدة المعرفة"
  },
  "icon": "BookOpen",
  "when": {
    "intent": "record a solved case as a knowledge-base entry"
  },
  "route": "do",
  "gate": null,
  "slots": {
    "school": {
      "choice": [
        "alabidae"
      ],
      "default": "alabidae"
    },
    "case_id": {
      "ask": "the case id from the support ledger (no names or numbers)"
    },
    "case_kind": {
      "choice": [
        "login",
        "mic and camera",
        "accounts",
        "timetable",
        "other"
      ],
      "default": "other"
    },
    "today": {
      "context": "today"
    }
  },
  "data": "own",
  "drive": 0.6,
  "weight": 2,
  "role": "next",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "record the answer",
      "add to the knowledge base",
      "save the answer",
      "knowledge base entry",
      "write the kb entry",
      "record the fix"
    ],
    "ar": [
      "سجّل الإجابة في قاعدة المعرفة",
      "سجل الإجابة",
      "أضف إلى قاعدة المعرفة",
      "احفظ الإجابة",
      "مدخل قاعدة المعرفة",
      "سجل الحل"
    ]
  }
}
---

## Task
Turn the solved case {{case_id}} ({{case_kind}}) into one entry of the support knowledge base, so the next case like it is answered at once.

## Context
- School: {{school}}; case {{case_id}}. Read what was solved from the ledger.
- Today: {{today}}

## References
- Follow the school-support skill: the knowledge-base step and its tool.
- The knowledge base is public to the repo, so the entry must stand alone.

## Constraints
- The entry holds no personal data: no names, numbers, PINs, school names or message text. Say "the user" and "the school".
- Write the question the way people ask it, then the short answer, then the steps.
- Never promise a date or a result the product does not give.

## Deliverable
- The entry in the knowledge base, with its kind, in Arabic first and English mirrored.
- One line stating which case id it came from.
