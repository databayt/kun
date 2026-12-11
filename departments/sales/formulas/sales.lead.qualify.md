---
{
  "id": "sales.lead.qualify",
  "label": {
    "en": "Qualify a reply",
    "ar": "أهّل الرد"
  },
  "icon": "BadgeCheck",
  "when": {
    "intent": "qualify a lead that has replied"
  },
  "route": "do",
  "gate": null,
  "slots": {
    "record_id": {
      "ask": "the CRM record id of the lead that replied"
    },
    "stage": {
      "choice": [
        "lead",
        "replied",
        "quoted",
        "trial",
        "paying"
      ],
      "default": "replied"
    },
    "touch": {
      "choice": [
        "WhatsApp",
        "call",
        "email",
        "visit"
      ],
      "default": "WhatsApp"
    },
    "today": {
      "context": "today"
    },
    "crm_doc_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/docs/crm.mdx"
    },
    "funnel_doc_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/docs/funnel.mdx"
    }
  },
  "data": "private",
  "drive": 0.9,
  "weight": 2,
  "role": "next",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "qualify a reply",
      "qualify the lead",
      "qualify a lead",
      "score the reply",
      "is the lead ready",
      "qualify the school"
    ],
    "ar": [
      "أهّل الرد",
      "أهل الرد",
      "أهل العميل",
      "تأهيل العميل",
      "هل العميل جاهز",
      "قيّم الرد"
    ]
  },
  "next": [
    "sales.quote.school",
    "sales.followup.today"
  ]
}
---

## Task
Qualify the reply on CRM record {{record_id}}: where the lead stands, what it needs next and what to say. Draft only; send nothing.

## Context
- Lead: CRM record {{record_id}}. Read its name, stage, notes and history from the CRM; never copy them elsewhere.
- Stage as the owner sees it: {{stage}} · last touch: {{touch}} · today: {{today}}

## References
- Follow the funnel skill: the gate ladder, the segments, the stall clock.
- The funnel: {{funnel_doc_url}}
- The CRM and how to reach it: {{crm_doc_url}}

## Constraints
- Use the funnel skill and stop at its gate: advance the gate only when the reply supports it, and a drafted touch never sends without a recorded human yes.
- Never invent a price, a discount, a date or a promise. If the lead asks for one, write it as a question for the owner.
- No contact details or personal data outside the CRM.

## Deliverable
- The verdict in two lines: the gate now, and the one thing that would move it.
- A drafted answer in the lead's language, marked DRAFT: not sent.
- The CRM note you would write on record {{record_id}}, and the question "Shall I log it and send?".

Done when: the verdict, the draft answer marked not sent and the CRM note are in the reply, and nothing is logged before the owner says yes.
