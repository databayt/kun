---
{
  "id": "support.loop.run",
  "label": {
    "en": "Run the support loop",
    "ar": "شغّل حلقة الدعم"
  },
  "icon": "RefreshCw",
  "when": {
    "intent": "run one pass of the support loop for a school"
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
    },
    "loop_doc_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/docs/support-loop.mdx"
    }
  },
  "data": "private",
  "drive": 0.9,
  "weight": 3,
  "role": "start",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "run the support loop",
      "support loop",
      "run support",
      "one pass of support",
      "start the support loop",
      "run the loop"
    ],
    "ar": [
      "شغّل حلقة الدعم",
      "حلقة الدعم",
      "شغل الدعم",
      "دورة دعم",
      "ابدأ حلقة الدعم",
      "شغل الحلقة"
    ]
  },
  "next": ["support.case.reply", "support.kb.record", "support.ledger.log"]
}
---

## Task
Run one pass of the support loop for school {{school}}: read the groups, triage, diagnose, draft the replies and log each case. Stop at the send gate.

## Context
- School: {{school}}; its config is the file of that name in scripts/support/schools. One school per run.
- Today: {{today}}

## References
- Follow the school-support skill: the per-case loop and its hard rules.
- The support department and the loop: {{support_doc_url}} and {{loop_doc_url}}

## Constraints
- Use the school-support skill and stop at its send gate: drafts are held, nothing is sent, and production stays read-only.
- One school, one pass. A school that is down is P0 and goes first.
- No names, phone numbers, PINs or message text in any issue, note or file; a case is named by its case id.
- Anything that needs a prod write or a code change is written as a question for the owner.

## Deliverable
- A table of the cases touched: case id, kind, priority, stage now.
- The drafts held at the send gate, each marked DRAFT: not sent.
- What needs the owner's decision first, in one line.

Done when: the case table, the held drafts and the one line for the owner are written, and nothing has been sent.

Stops at: the send gate, where each held reply waits for the owner's yes.
