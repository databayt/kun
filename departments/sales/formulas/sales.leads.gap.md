---
{
  "id": "sales.leads.gap",
  "label": {
    "en": "Close the contact gap",
    "ar": "أغلق فجوة التواصل"
  },
  "icon": "PhoneOff",
  "when": {
    "intent": "close the contact gap: schools in the CRM with no way to reach them"
  },
  "route": "plan",
  "subs": [
    "leads"
  ],
  "gate": null,
  "slots": {
    "queue": {
      "choice": [
        "all",
        "facebook",
        "web"
      ],
      "default": "all"
    },
    "today": {
      "context": "today"
    },
    "repo": {
      "context": "repo",
      "default": "hogwarts"
    },
    "scrape_doc_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/docs/scrape.mdx"
    },
    "crm_doc_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/docs/crm.mdx"
    }
  },
  "drive": 0.8,
  "weight": 2,
  "role": "next",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "close the contact gap",
      "contact gap report",
      "schools we cannot reach",
      "how big is the contact gap",
      "schools with no contact"
    ],
    "ar": [
      "اغلق فجوة التواصل",
      "فجوة التواصل",
      "مدارس لا نستطيع الوصول إليها",
      "مدارس بلا وسيلة تواصل",
      "كم مدرسة بلا رقم"
    ]
  },
  "next": [
    "sales.leads.find",
    "sales.shortlist.draw"
  ]
}
---

## Task
Report the contact gap for the {{queue}} queue and propose the cheapest way to close it: the schools in the CRM we cannot reach yet, grouped by what would make them reachable. A batch can only go to a school we can reach, so the shortlist grows faster here than by discovering new schools.

## Context
- Today: {{today}} · repo {{repo}}
- The gap splits schools by how they can be reached: CONTACTABLE, FB_PAGE (the page is not read yet), WEBSITE (the site is not read yet) and MAP_ONLY. The numbers come from the census file, never from memory; state the file's date.

## References
- Lead acquisition and the gap report (section 1): the scrape skill, `~/.claude/skills/scrape/SKILL.md`
- The census: `scripts/crm/contact-gap.ts` in hogwarts, which writes `scripts/crm/.data/contact-gap.json`
- The yield of past enrichment runs: `.claude/logs/scrape-runs.log` in kun
- Lanes and the contact gap: {{scrape_doc_url}} · the CRM: {{crm_doc_url}}

## Constraints
- Read the census file first and run the census again only when the file is more than a week old, because a fresh census costs minutes and the yield log already shows the trend.
- Show schools as CRM record ids only, because names, numbers and addresses stay in the CRM and this repo is public.
- Count a landline as unreachable, because WhatsApp goes to verified mobile numbers only.
- Propose each enrichment run with its measured yield and stop: a run that writes contacts waits for the owner's yes, because it changes the records the batches are drawn from.

## Deliverable
- One line: the gap now (schools per tier, with the file's date) and the change since the previous run.
- A table per queue: queue · schools · what would make them reachable · expected yield · cost.
- The one move that would close the most gap this week.

Done when: the gap numbers carry the file's date, every queue has its move and expected yield, and no CRM record was changed.
Stops at: the owner's yes before any enrichment run that writes to the CRM.
