---
{
  "id": "sales.wave.propose",
  "label": {
    "en": "Propose the next batch",
    "ar": "اقترح الدفعة التالية"
  },
  "icon": "Send",
  "when": {
    "intent": "draw the next outreach batch for the owner to approve"
  },
  "route": "plan",
  "subs": [
    "outreach"
  ],
  "gate": null,
  "slots": {
    "order": {
      "choice": [
        "top",
        "bottom",
        "spread"
      ],
      "default": "top"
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
    "journey_doc_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/docs/sales-journey.mdx"
    }
  },
  "drive": 1,
  "weight": 2,
  "role": "next",
  "board": false,
  "record": "none",
  "due": {
    "weekdays": [
      4
    ]
  },
  "triggers": {
    "en": [
      "propose the next wave",
      "draw up the next wave",
      "build next week's wave",
      "next wave candidates",
      "wave for approval"
    ],
    "ar": [
      "اقترح الموجة التالية",
      "جهز اقتراح موجة جديدة",
      "اسحب موجة جديدة للاعتماد",
      "مرشحو موجة جديدة"
    ]
  },
  "next": [
    "sales.wave.approve"
  ]
}
---

## Task
Draw the next outreach batch for {{login}} to approve: the recipients, their segments, the exact message bodies and the send caps, as one proposal that the owner's single yes can cover. Draw it and stop; nothing is sent.

## Context
- Today: {{today}} · repo {{repo}} · draw order {{order}} (top is the head of the fit ranking, bottom the lowest scores, spread an even sample)
- The Thursday job (`sales-weekly`) proposes one batch a week. Use this when a batch is wanted out of turn or the weekly proposal needs another draw.
- A batch is the shortlist, WhatsApp first. It steps up the ramp (10, 20, 30) only after the previous batch delivered to at least 80% of the schools it reached.

## References
- The planner: `pnpm crm:funnel-next-wave` in hogwarts (`scripts/funnel/next-wave.ts`); `--propose` writes `scripts/crm/.data/waves/<wave>.proposal.json` with ids and body hashes and `"approved": null`
- The journey, caps and the one yes: {{journey_doc_url}}

## Constraints
- Run the planner first without `--propose`, because it only prints the plan and writes nothing; write the proposal file only after {{login}} says yes to the draw.
- Warm schools are never in a batch, because people work them and the loop never messages them.
- Show recipients as CRM record ids and message bodies with their hash; the proposal issue is public, so no names, numbers or addresses.
- Approving belongs to `sales.wave.approve`, never to this formula: one recorded yes covers the recipients and the exact bodies, and it must come from {{login}} in that conversation.

## Deliverable
- A table: batch number · recipients per lane · segments · variants · caps · body hashes.
- The question "Write the proposal for batch N?".

Done when: the planned batch is shown with its counts, segments, caps and variants and, after the yes, the proposal file exists with `"approved": null`.
Stops at: the owner's yes to write the proposal; the batch's own yes is `sales.wave.approve`.
