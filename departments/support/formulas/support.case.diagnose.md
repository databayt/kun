---
{
  "id": "support.case.diagnose",
  "label": {
    "en": "Diagnose a case",
    "ar": "شخّص حالة"
  },
  "icon": "Stethoscope",
  "when": {
    "intent": "find the cause of one support case"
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
    },
    "lane_kind": {
      "choice": [
        "case"
      ],
      "default": "case"
    },
    "recipe": {
      "lane": "recipe",
      "of": "lane_kind",
      "default": "No lane recipe for this job yet: use the steps below."
    },
    "lane_questions": {
      "lane": "questions",
      "of": "lane_kind",
      "default": "none"
    }
  },
  "data": "private",
  "drive": 0.8,
  "weight": 3,
  "role": "next",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "diagnose a case",
      "diagnose the case",
      "find the cause",
      "why can the user not log in",
      "reproduce the problem",
      "check the case"
    ],
    "ar": [
      "شخّص حالة",
      "شخص حالة",
      "شخّص الحالة",
      "اعرف السبب",
      "أعد إنتاج المشكلة",
      "افحص الحالة"
    ]
  },
  "next": ["support.case.reply", "support.kb.record"]
}
---

## Task
Find the cause of case {{case_id}} ({{case_kind}}) for school {{school}} and say what fixes it.

## Context
- The lane ({{lane_kind}}): the tools, model lanes, effort and gates it was built for.

{{recipe}}

- Lane questions (when you ask the owner anything, ask only these; a lane question replaces a generic one about the same choice): {{lane_questions}}
- School: {{school}}; case {{case_id}} in the support ledger. Read the rest of the case from the ledger, never from this chat.
- Today: {{today}}

## References
- Follow the school-support skill: the per-case loop and its hard rules.
- The school's config in scripts/support/schools.

## Constraints
- Use the school-support skill. Reproduce the problem on the demo tenant first.
- Production is read-only: a read is fine, a write needs the owner to say apply, and a backup comes first.
- No deploys or heavy reads during the school day, and never re-issue a working PIN.
- No names, numbers or PINs in any note; use the case id.

## Deliverable
- The cause in two lines, what you reproduced, and the fix with its risk.
- If the fix needs a prod write or a code change, say so as a question for the owner. Write nothing.

Done when: the cause is stated in two lines with what was reproduced, and any production write or code change is posed as a question to the owner.
