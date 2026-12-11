---
{
  "id": "sales.proposal.write",
  "label": {
    "en": "Write a proposal",
    "ar": "اكتب عرضاً"
  },
  "icon": "FileText",
  "when": {
    "intent": "write a client proposal for a school"
  },
  "route": "do",
  "gate": null,
  "slots": {
    "record_id": {
      "ask": "the CRM record id of the school"
    },
    "students": {
      "ask": "the number of students the school has, e.g. 250"
    },
    "market": {
      "choice": [
        "sa",
        "ae",
        "eg",
        "sd",
        "rw"
      ],
      "default": "sa"
    },
    "market_name": {
      "json": "content/media/markets.json",
      "path": "{{market}}.name.en"
    },
    "currency": {
      "json": "content/media/markets.json",
      "path": "{{market}}.currency"
    },
    "price": {
      "json": "content/media/markets.json",
      "path": "{{market}}.price"
    },
    "minimum_students": {
      "value": "250"
    },
    "minimum": {
      "mul": [
        "price",
        "minimum_students"
      ]
    },
    "subtotal": {
      "mul": [
        "price",
        "students"
      ]
    },
    "total": {
      "max": [
        "minimum",
        "subtotal"
      ]
    },
    "instalment": {
      "mul": [
        "total",
        "0.25"
      ]
    },
    "lang": {
      "choice": [
        "ar",
        "en"
      ],
      "default": "ar"
    },
    "language": {
      "map": {
        "ar": "Arabic first, English mirrored",
        "en": "English first, Arabic mirrored"
      },
      "of": "lang"
    },
    "brand": {
      "choice": [
        "Balqalam",
        "Hogwarts",
        "Mkan",
        "Databayt"
      ],
      "default_by_repo": {
        "hogwarts": "Balqalam",
        "mkan": "Mkan",
        "kun": "Databayt"
      },
      "default": "Balqalam"
    },
    "repo": {
      "context": "repo",
      "default": "hogwarts"
    },
    "today": {
      "context": "today"
    },
    "terms": {
      "value": "a free first month, then the price per student per year with a yearly minimum (the minimum covers up to 250 students; every student above 250 adds the per-student price); paid in four equal instalments of 25% on the last day of four consecutive months from the month billing starts; quoted all-in with no VAT added; no discount (decision D-20261129-pricing-minimum-quarters)"
    },
    "markets_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/media/markets.json"
    },
    "rates_url": {
      "value": "https://github.com/databayt/hogwarts/blob/main/src/components/saas-marketing/pricing/rates.ts"
    },
    "crm_doc_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/docs/crm.mdx"
    },
    "lane_kind": {
      "choice": [
        "proposal"
      ],
      "default": "proposal"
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
  "drive": 0.85,
  "weight": 4,
  "role": "start",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "write a proposal",
      "client proposal",
      "draft the offer",
      "school proposal",
      "proposal for a school"
    ],
    "ar": [
      "اكتب عرضا",
      "عرض تجاري",
      "عرض لمدرسة",
      "صياغة العرض",
      "جهز عرضا"
    ]
  },
  "next": [
    "sales.deal.review",
    "sales.sprint.close"
  ]
}
---

## Task
Write the proposal for one school ({{students}} students, {{market_name}}): the challenge, the solution, the price, the timeline and why databayt. Draft for the owner's review; send nothing.

## Context
- The lane ({{lane_kind}}): the tools, model lanes, effort and gates it was built for.

{{recipe}}

- Lane questions (when you ask the owner anything, ask only these; a lane question replaces a generic one about the same choice): {{lane_questions}}
- School: CRM record {{record_id}}. Read its name, contact, stage and any notes from the CRM; never copy them elsewhere.
- Brand: {{brand}} (the name the school sees) · repo {{repo}}
- Language: {{language}}
- Price: {{price}} {{currency}} per student per year · total for the year {{total}} {{currency}} for {{students}} students (never below the yearly minimum)
- Yearly minimum: {{minimum}} {{currency}} (covers up to {{minimum_students}} students) · students × price: {{subtotal}} {{currency}}
- Payment: four equal instalments of {{instalment}} {{currency}} on the last day of four consecutive months, starting the month billing starts (after the free month)
- Terms: {{terms}}
- Today: {{today}}

## References
- Approved price and currency per market: {{markets_url}}
- Where the terms come from: {{rates_url}}
- The CRM and how to reach it: {{crm_doc_url}}

## Constraints
- The price and terms above are the only commercial content. Never invent a discount, a clause or a feature the product does not have.
- The challenge section uses only what the CRM record or the school itself has said; mark any inference as one.
- Value before payment: the solution section shows one small real result before the price.
- Log the proposal as drafted, not sent, on CRM record {{record_id}}.

## Deliverable
- The proposal in Markdown, ready for PDF or Notion: the school's challenge · the solution and the features it uses · the price and payment schedule · the timeline from the free first month to go-live · why databayt.
- The two-line message that would carry it, marked DRAFT: not sent.
- One line stating the CRM note written, and the question "Shall I send it?". It goes only after the owner's explicit yes.

Done when: the proposal is in the reply with its two-line message marked not sent, and the CRM note is logged as drafted.
