---
{
  "id": "support.incident.open",
  "label": {
    "en": "Open an incident",
    "ar": "افتح حادثة"
  },
  "icon": "Siren",
  "when": {
    "intent": "production is broken and needs a structured response"
  },
  "route": "do",
  "gate": null,
  "slots": {
    "what": {
      "ask": "what is broken and for whom, in one line; no names"
    },
    "severity": {
      "choice": [
        "P0",
        "P1",
        "P2",
        "P3"
      ],
      "default": "P1"
    },
    "repo": {
      "context": "repo",
      "default": "hogwarts"
    },
    "today": {
      "context": "today"
    },
    "lane_kind": {
      "choice": [
        "incident"
      ],
      "default": "incident"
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
  "data": "own",
  "drive": 0.7,
  "weight": 3,
  "role": "start",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "open an incident",
      "production is down",
      "there is an outage",
      "users cannot log in",
      "start an incident",
      "incident response"
    ],
    "ar": [
      "افتح حادثة",
      "الإنتاج متوقف",
      "هناك انقطاع",
      "المستخدمون لا يستطيعون الدخول",
      "ابدأ حادثة",
      "استجابة للحادثة"
    ]
  },
  "next": ["support.deploy.sweep", "support.domain.check"]
}
---

## Task
Open an incident for repo {{repo}}: {{what}}. Start at severity {{severity}} and confirm it.

## Context
- The lane ({{lane_kind}}): the tools, model lanes, effort and gates it was built for.

{{recipe}}

- Lane questions (when you ask the owner anything, ask only these; a lane question replaces a generic one about the same choice): {{lane_questions}}
- Repo: {{repo}}; today: {{today}}
- A school that is down is P0.

## References
- Follow the incident skill: classify, diagnose with the traces and logs, fix or roll back, verify, write the postmortem.

## Constraints
- Use the incident skill and stop at its gates. A rollback or a production change waits for the owner's yes.
- No names or personal data in the incident issue.
- Say plainly what you do not know yet; give no time to recovery that you cannot back.

## Deliverable
- The severity you confirm, the cause so far, and the next step with its risk.
- The postmortem draft once recovery is verified, as a question for the owner before it is posted.

Done when: the severity, the cause so far and the next step with its risk are stated, and no rollback or production change has been made.

Stops at: the owner's yes on a rollback, a production change or posting the postmortem.
