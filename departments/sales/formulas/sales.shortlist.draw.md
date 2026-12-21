---
{
  "id": "sales.shortlist.draw",
  "label": {
    "en": "Draw the shortlist",
    "ar": "اسحب القائمة المختصرة"
  },
  "icon": "ListFilter",
  "when": {
    "intent": "draw the shortlist of leads for the next batch"
  },
  "route": "plan",
  "gate": null,
  "slots": {
    "size": {
      "choice": [
        "50",
        "25",
        "100"
      ],
      "default": "50"
    },
    "segment": {
      "ask": "the segment to draw from, or 'all'",
      "default": "all"
    },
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
    "crm_doc_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/docs/crm.mdx"
    },
    "funnel_doc_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/docs/funnel.mdx"
    }
  },
  "data": "private",
  "drive": 1,
  "weight": 2,
  "role": "next",
  "board": false,
  "record": "none",
  "due": {
    "weekdays": [
      6
    ]
  },
  "triggers": {
    "en": [
      "draw the shortlist",
      "shortlist",
      "shortlist for the next wave",
      "pick the next schools",
      "who goes in the next wave"
    ],
    "ar": [
      "اسحب القائمة المختصرة",
      "القائمة المختصرة",
      "من يدخل الموجة القادمة",
      "اختر المدارس القادمة"
    ]
  },
  "next": [
    "sales.wave.propose",
    "sales.wave.approve"
  ]
}
---

## Task
Draw a shortlist of at most {{size}} leads from segment {{segment}} for {{login}} to review, ranked by score. Propose only; contact nobody and move no gate.

## Context
- Today: {{today}} · repo {{repo}}
- Candidates are COLD or PROSPECT leads with a verified mobile number, no opt-out and no touch inside the cadence. Warm schools are never shortlisted: people work them.
- Rank by the lead score (see sales.lead.score): the highest first, so one batch carries the schools most likely to answer.

## References
- The funnel: gates, segments, the cadence: {{funnel_doc_url}}
- The CRM and how to reach it: {{crm_doc_url}}

## Constraints
- Show every lead as a CRM record id only: no names, numbers or addresses in the issue or the chat.
- Never exceed the batch's send cap; the shortlist feeds a batch proposal, and the batch still needs its one recorded yes (sales.wave.approve).
- Moving a lead to SHORTLISTED in the CRM is a write: do it only after {{login}} says yes to the list.

## Deliverable
- A numbered table of at most {{size}} rows: CRM record id · score · segment · why it made the list.
- Under the table: how many were skipped and the top two reasons (no mobile, opted out, touched recently).
- End with the question "Shortlist these?". Nothing moves without the yes.

Done when: the table of at most {{size}} leads and the skipped-count line are in the reply, and no lead moved before the owner's yes.
