---
{
  "id": "sales.payment.record",
  "label": {
    "en": "Record a payment",
    "ar": "سجّل دفعة"
  },
  "icon": "ReceiptText",
  "when": {
    "intent": "record a payment that the owner confirms arrived"
  },
  "route": "do",
  "subs": [
    "payments"
  ],
  "gate": null,
  "slots": {
    "record_id": {
      "ask": "the CRM record id of the school that paid"
    },
    "amount": {
      "ask": "the amount that arrived, in SAR"
    },
    "login": {
      "context": "login"
    },
    "today": {
      "context": "today"
    },
    "journey_doc_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/docs/sales-journey.mdx"
    }
  },
  "drive": 1,
  "weight": 2,
  "role": "next",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "money received from a school",
      "log the money that arrived",
      "we got paid",
      "mark instalment paid",
      "they paid us"
    ],
    "ar": [
      "سجل دفعة",
      "سجل دفعة مستلمة",
      "استلمنا دفعة",
      "علم القسط مدفوعا",
      "وصلت الدفعة"
    ]
  },
  "next": [
    "sales.payment.due"
  ]
}
---

## Task
Record the payment of {{amount}} SAR from CRM record {{record_id}} once {{login}} confirms the money arrived, so collected cash and the school's stage are true.

## Context
- Today: {{today}} · logged by {{login}}
- `scripts/funnel/log.ts --kind=paid` writes a `paid` event to the ledger, moves the stage to PAID, appends the amount to `payments.json` and stamps `paidAt` on the school's earliest unpaid instalment when `instalments.json` lists it. The metrics take the largest figure per school, so one payment is never counted twice.
- The amount is in SAR as {{login}} states it; convert nothing yourself.

## References
- The writer: `scripts/funnel/log.ts` and `scripts/funnel/store.ts` in hogwarts
- The journey and the paid gate: {{journey_doc_url}}

## Constraints
- Record only after {{login}} says in this conversation that the money arrived, because a promise, a screenshot or "sent" is not collected cash and collected SAR is the company's north star.
- Run with `--dry-run` first, show its line, and apply only on the yes, because the write reaches both the ledger and the CRM.
- If the amount matches no instalment on the schedule, say so and ask; never edit the schedule, because amounts come from the signed contract.
- The note text carries no contact details or personal data.

## Deliverable
- The dry-run line, then the applied line after the yes.
- The instalment now marked paid, the stage now, and the next instalment with its due date.

Done when: the applied line reports ok, the instalment shows `paidAt` and the stage is PAID.
Stops at: {{login}}'s confirmation that the money arrived.
