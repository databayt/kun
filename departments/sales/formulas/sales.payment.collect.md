---
{
  "id": "sales.payment.collect",
  "label": {
    "en": "Collect a payment",
    "ar": "تحصيل دفعة"
  },
  "icon": "Banknote",
  "when": {
    "intent": "see which school instalments are due or late and draft the reminder"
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
    "window": {
      "choice": [
        "7",
        "14",
        "30"
      ],
      "default": "7"
    },
    "terms": {
      "value": "four equal instalments of 25% of the yearly total, each due on the last day of four consecutive months from the month billing starts; KSA pays SAR to the SAR bank account, Sudan pays the USD price in SDG at the day's rate by Bankak (decision D-20261129-pricing-minimum-quarters, price D-20261221-pricing-no-minimum)"
    },
    "rates_url": {
      "value": "https://github.com/databayt/hogwarts/blob/main/src/components/saas-marketing/pricing/rates.ts"
    },
    "crm_doc_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/docs/crm.mdx"
    },
    "funnel_doc_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/docs/funnel.mdx"
    },
    "lane_kind": {
      "choice": [
        "collect"
      ],
      "default": "collect"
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
  "weight": 4,
  "role": "next",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "collect a payment",
      "who owes us",
      "payments due",
      "instalment due",
      "did they pay",
      "invoice reminder",
      "collections"
    ],
    "ar": [
      "تحصيل دفعة",
      "من عليه دفعة",
      "الدفعات المستحقة",
      "القسط المستحق",
      "هل دفعوا",
      "تذكير بالدفع"
    ]
  },
  "next": [
    "sales.payment.record"
  ]
}
---

## Task
For {{login}}: list every school instalment that is late or falls due in the next {{window}} days, and draft one reminder for each. Read only; send nothing.

## Context
- The lane ({{lane_kind}}): the tools, model lanes, effort and gates it was built for.

{{recipe}}

- Lane questions (when you ask the owner anything, ask only these; a lane question replaces a generic one about the same choice): {{lane_questions}}
- Today: {{today}} · repo {{repo}}
- Terms: {{terms}}
- There is no in-app billing yet: `trialEndsAt` is never set and invoices go out by hand (WhatsApp or email). The contract dates and amounts on each deal in the CRM are the only schedule, so read them, never a remembered figure.
- A school at the PILOT, TRIAL or PAID gate with a signed contract is in scope. Read each deal's contract start, yearly total, the instalments logged as paid, and the last payment note.

## References
- The price and instalment rules, in code: {{rates_url}}
- The funnel gates (a first collected payment moves a school to PAID): {{funnel_doc_url}}
- The CRM and how to reach it: {{crm_doc_url}}

## Constraints
- Amounts come only from the contract on the deal. Never invent an amount, a late fee, a discount or a new date. If the deal holds no contract total, say UNKNOWN and ask the owner.
- A payment counts as collected only when the owner confirms the money arrived. A promise, a screenshot or "sent" is logged as a promise, not as paid.
- Reminders are polite and short, and go in Arabic first on the school's own channel (per school: a school that set its own group is answered only there). No reminder before the due date unless the school asked for one.
- Change nothing in the CRM and send nothing. The table and the drafts are the deliverable.

## Deliverable
- A table: CRM record id · school · instalment n of 4 · amount and currency · due date · status (late by N days, due in N days, promised, paid) · the last payment note.
- Under it, one DRAFT: not sent reminder per late or due row.
- One line with the cash total due in the window and the total already late.
- End with the questions "Which of these was paid?" (to log in the CRM as collected) and "Shall I send the reminders?". Each waits for the owner's yes.

Done when: the table, the unsent drafts, the cash totals and the two questions are in the reply, and nothing was sent or changed in the CRM.
