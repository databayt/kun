---
{
  "id": "sales.sprint.close",
  "label": {
    "en": "Close a sprint deal",
    "ar": "أغلق صفقة الدورة"
  },
  "icon": "Handshake",
  "when": {
    "intent": "move a sprint deal to its close"
  },
  "route": "plan",
  "gate": null,
  "slots": {
    "record_id": {
      "ask": "the CRM record id the sprint task carries"
    },
    "login": {
      "context": "login"
    },
    "today": {
      "context": "today"
    },
    "markets_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/media/markets.json"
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
  "weight": 3,
  "role": "next",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "close a sprint deal",
      "close the deal",
      "sprint deal",
      "close the sprint task",
      "move the deal forward",
      "close the sale"
    ],
    "ar": [
      "أغلق صفقة الدورة",
      "أغلق الصفقة",
      "صفقة الدورة",
      "أغلق مهمة الدورة",
      "حرك الصفقة",
      "أتم البيع"
    ]
  },
  "next": [
    "sales.deal.review",
    "sales.payment.due"
  ]
}
---

## Task
For {{login}}: take the sprint task on CRM record {{record_id}} to its close. Say where the deal stands, what the next touch is and when, and whether a quote is due.

## Context
- Deal: CRM record {{record_id}}. Read its stage, notes and history from the CRM; never copy them elsewhere.
- Today: {{today}}

## References
- Follow the funnel skill first: the gate, the stall clock, the next touch.
- If a quote is due, then the quote step: approved price per market: {{markets_url}}
- The funnel: {{funnel_doc_url}} · the CRM: {{crm_doc_url}}

## Constraints
- Use the funnel skill and stop at its gate. Read and propose; change nothing in the CRM and send nothing.
- Quote only from the approved pricing source; never invent a price, a discount, a clause or a date. Anything else is a question for the owner.
- No contact details or personal data outside the CRM.

## Deliverable
- Where it stands, the next touch with its date, and whether the quote is due, in a few lines.
- A drafted touch, marked DRAFT: not sent, and the quote draft if one is due.
- The question to the owner: what to log and what to send.

Done when: where the deal stands, the next touch with its date and whether a quote is due are stated, with the draft marked not sent.
