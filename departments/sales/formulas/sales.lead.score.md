---
{
  "id": "sales.lead.score",
  "label": {
    "en": "Score a lead",
    "ar": "قيّم عميلاً محتملاً"
  },
  "icon": "Gauge",
  "when": {
    "intent": "score how ready a lead is to be reached"
  },
  "route": "plan",
  "gate": null,
  "slots": {
    "record_id": {
      "ask": "the CRM record id of the lead to score"
    },
    "today": {
      "context": "today"
    },
    "repo": {
      "context": "repo",
      "default": "hogwarts"
    },
    "crm_doc_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/docs/crm.mdx"
    },
    "funnel_doc_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/docs/funnel.mdx"
    }
  },
  "data": "private",
  "drive": 0.8,
  "weight": 1,
  "role": "next",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "score a lead",
      "score the lead",
      "lead score",
      "how good is this lead",
      "rate the lead"
    ],
    "ar": [
      "قيّم العميل",
      "قيم العميل المحتمل",
      "تقييم العميل",
      "درجة العميل"
    ]
  },
  "next": [
    "sales.shortlist.draw"
  ]
}
---

## Task
Score the lead on CRM record {{record_id}} from 0 to 100: how ready it is to be reached, and why. Read only; change nothing.

## Context
- Lead: CRM record {{record_id}} · repo {{repo}} · today {{today}}. Read its fields, notes and history from the CRM; never copy them elsewhere.
- A lead scores higher for: a verified mobile number, a described school (students, stage, city), a segment that has replied before, and a recent sign of life. It scores lower for: a missing contact, a past opt-out, a dormant gate.

## References
- The funnel: gates, segments, the stall clock: {{funnel_doc_url}}
- The CRM and how to reach it: {{crm_doc_url}}

## Constraints
- Score only from what the CRM holds; never guess a missing field, say it is missing.
- A lead that opted out scores 0 and is never shortlisted.
- Write the score and its reasons as a CRM note by record id only, after the owner says yes. No contact details or personal data in the note.

## Deliverable
- One line: the score and the band (hot 70+, warm 40-69, cold below 40).
- Up to four reasons, each one a field of the record and what it added or took away.
- The one missing field that would raise the score most, and who can fill it.

Done when: the score, its band and up to four reasons are stated, and no note is written before the owner says yes.
