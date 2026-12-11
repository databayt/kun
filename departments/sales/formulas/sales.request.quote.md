---
{
  "id": "sales.request.quote",
  "label": {
    "en": "Quote a request",
    "ar": "عرض سعر لطلب"
  },
  "icon": "FileSignature",
  "when": {
    "intent": "scope and quote a request that arrived through databayt.org"
  },
  "route": "do",
  "gate": null,
  "slots": {
    "record_id": {
      "ask": "the CRM record id of the request"
    },
    "kind": {
      "choice": [
        "web design",
        "a custom solution",
        "a mobile app"
      ],
      "default": "web design"
    },
    "brief": {
      "ask": "what the client asked for, in one or two lines, with no names"
    },
    "today": {
      "context": "today"
    },
    "crm_doc_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/docs/crm.mdx"
    }
  },
  "data": "private",
  "drive": 1,
  "weight": 4,
  "role": "start",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "quote a request",
      "quote a client request",
      "price a request",
      "request for a quote",
      "website request quote",
      "quote a mobile app"
    ],
    "ar": [
      "عرض سعر لطلب",
      "عرض سعر لطلب عميل",
      "سعّر طلبا",
      "طلب عرض سعر",
      "عرض سعر موقع",
      "عرض سعر تطبيق"
    ]
  },
  "next": [
    "sales.deal.review"
  ]
}
---

## Task
Scope the request on CRM record {{record_id}} ({{kind}}) and draft the proposal for the owner's review. Send nothing.

## Context
- Request: CRM record {{record_id}}, which arrived through databayt.org. Read the client and the details from the CRM; never copy them elsewhere.
- Kind: {{kind}}
- What the client asked for: {{brief}}
- Today: {{today}}

## References
- Follow the proposal skill for the structure, and the pricing skill for the price.
- The CRM and how to reach it: {{crm_doc_url}}

## Constraints
- Price only from an approved rate that the pricing skill or a file in this repo states. If there is none for this kind, give the scope and the effort and write the price as a question for the owner.
- Never invent a price, a date, a discount or a promise. Mark every assumption as one.
- Nothing is sent: the proposal is a draft until the owner says yes.
- No contact details or personal data outside the CRM.

## Deliverable
- The scope: what is in, what is out, and the effort in plain terms.
- The proposal draft in Arabic first, English mirrored, marked DRAFT: not sent.
- The price line, or the question for the owner where no approved rate exists.
- One line stating the CRM note written on record {{record_id}}, and the question "Shall I send it?".

Done when: the scope, the proposal draft (not sent) and the price line or the owner's question are in the reply, with the CRM note stated.
