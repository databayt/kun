---
{
  "id": "sales.quote.school",
  "label": {
    "en": "Quote a school",
    "ar": "عرض سعر لمدرسة"
  },
  "icon": "Receipt",
  "when": {
    "intent": "price a school from the approved pricing"
  },
  "route": "do",
  "gate": null,
  "slots": {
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
    "record_id": {
      "ask": "the CRM record id of the school, e.g. the id shown in Twenty"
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
        "quote"
      ],
      "default": "quote"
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
  "drive": 1,
  "weight": 3,
  "role": "start",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "quote a school",
      "price a school",
      "school quote",
      "build a quote",
      "how much for a school"
    ],
    "ar": [
      "عرض سعر لمدرسة",
      "عرض سعر",
      "سعر المدرسة",
      "كم السعر لمدرسة",
      "جهز عرض سعر"
    ]
  },
  "next": [
    "sales.proposal.write",
    "sales.deal.review"
  ]
}
---

## Task
Prepare a quote for one school: {{students}} students in {{market_name}}, priced from the approved pricing, ready for the owner to review. Draft only; send nothing.

## Context
- The lane ({{lane_kind}}): the tools, model lanes, effort and gates it was built for.

{{recipe}}

- Lane questions (when you ask the owner anything, ask only these; a lane question replaces a generic one about the same choice): {{lane_questions}}
- School: CRM record {{record_id}}. Read its name, contact and stage from the CRM; never copy them anywhere else.
- Brand: {{brand}} (the name the school sees) · repo {{repo}}
- Students: {{students}}
- Market: {{market_name}} · price {{price}} {{currency}} per student per year
- Total for the year: {{total}} {{currency}} (the larger of the minimum and students × price)
- Yearly minimum: {{minimum}} {{currency}} (covers up to {{minimum_students}} students) · students × price: {{subtotal}} {{currency}}
- Payment: four equal instalments of {{instalment}} {{currency}} on the last day of four consecutive months, starting the month billing starts (after the free month)
- Terms: {{terms}}
- Today: {{today}}

## References
- Approved price and currency per market: {{markets_url}}
- Where the terms come from (the pricing decision, in code): {{rates_url}}
- The CRM and how to reach it: {{crm_doc_url}}

## Constraints
- Use only the price and terms above. Do not round, discount or add a clause the pricing source does not state; if the school asks for something else, write it as a question for the owner.
- Value before payment: open with one concrete result the school gets in its first month, then the price.
- Read the CRM through the lead or funnel agent; the key stays in the Keychain and is never printed.
- Log that a quote was drafted, with the total, on CRM record {{record_id}}. Do not log it as sent.

## Deliverable
- The quote in Arabic first, English mirrored: one result the school gets, the students and the per-student price, the total, the payment schedule and the free first month, and one line saying what the school does next.
- The same quote as a two-line message ready to send, marked DRAFT: not sent. It goes out only after the owner's explicit yes.
- One line stating the CRM note you wrote on record {{record_id}}.

Done when: the quote and its two-line message are in the reply, marked not sent, and the CRM note logs a drafted quote with its total.
