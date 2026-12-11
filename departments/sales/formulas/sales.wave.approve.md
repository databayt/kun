---
{
  "id": "sales.wave.approve",
  "label": {
    "en": "Approve the wave",
    "ar": "اعتمد الموجة"
  },
  "icon": "CheckCheck",
  "when": {
    "intent": "review and approve the proposed outreach wave"
  },
  "route": "plan",
  "gate": null,
  "slots": {
    "login": {
      "context": "login"
    },
    "today": {
      "context": "today"
    },
    "repo": {
      "context": "repo",
      "default": "hogwarts"
    },
    "funnel_doc_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/docs/sales-journey.mdx"
    }
  },
  "drive": 1,
  "weight": 1,
  "role": "next",
  "board": false,
  "record": "none",
  "due": {
    "weekdays": [
      0
    ]
  },
  "triggers": {
    "en": [
      "approve the wave",
      "approve wave",
      "wave proposal",
      "next wave",
      "the wave"
    ],
    "ar": [
      "اعتمد الموجة",
      "اعتماد الموجة",
      "الموجة القادمة",
      "موجة"
    ]
  },
  "next": [
    "sales.wave.report",
    "sales.followup.today"
  ]
}
---

## Task
Show {{login}} the pending wave proposal and record the one yes that covers it. Nothing is approved without that yes.

## Context
- Today: {{today}} · repo {{repo}}
- The proposal is the open issue titled "Wave N proposal — approve?" (made by `pnpm crm:funnel-weekly`). One yes covers its recipients and its exact message bodies; after it the loop sends touches 1 and 2 on its own.
- Warm schools are never in a wave: people work them, and they sit on the Today list.

## References
- The sales journey, gates and safety rules: {{funnel_doc_url}}

## Constraints
- Show recipients as CRM record ids only: no names, numbers or addresses in the issue or the chat.
- Show every message body exactly as it will be sent, with its hash. If a body changes after the yes, the hash no longer matches and tick refuses to send it.
- Show the send caps for the wave (the ramp) and the variant arms with their counts.
- Record the yes only when {{login}} says it in this conversation: `next-wave.ts --approve <wave> --by <login>`. Never approve on someone's behalf.

## Deliverable
- A short table: wave number, recipient count, segments, variants, caps, body hash.
- The question "Approve wave N?". On a yes, run the approve command and reply on the proposal issue with the result.

Done when: the wave table and the question are shown and, after a yes from the person who asked, the approval is recorded and answered on the proposal issue.
