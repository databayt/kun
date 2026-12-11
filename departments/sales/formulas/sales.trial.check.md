---
{
  "id": "sales.trial.check",
  "label": {
    "en": "Check a trial",
    "ar": "افحص التجربة"
  },
  "icon": "FlaskConical",
  "when": {
    "intent": "check a school in its trial month: usage and the next step"
  },
  "route": "plan",
  "subs": [
    "deals"
  ],
  "gate": null,
  "slots": {
    "record_id": {
      "ask": "the CRM record id of the school in its trial"
    },
    "login": {
      "context": "login"
    },
    "today": {
      "context": "today"
    },
    "rates_url": {
      "value": "https://github.com/databayt/hogwarts/blob/main/src/components/saas-marketing/pricing/rates.ts"
    },
    "journey_doc_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/docs/sales-journey.mdx"
    }
  },
  "drive": 0.9,
  "weight": 2,
  "role": "next",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "check the trial",
      "trial month check",
      "how is the trial going",
      "school in trial",
      "trial usage"
    ],
    "ar": [
      "افحص التجربة",
      "كيف التجربة",
      "مدرسة في التجربة",
      "استخدام المدرسة في التجربة"
    ]
  },
  "next": [
    "sales.quote.school",
    "sales.proposal.write",
    "sales.chat.takeover"
  ]
}
---

## Task
Check the school on CRM record {{record_id}} in its trial month for {{login}}: what it has used, how many days remain and the next step toward a quote, so the trial ends in a decision and not in silence.

## Context
- Today: {{today}}
- The trial is one free month (`TRIAL_MONTHS` in rates.ts). Trial usage is the lever behind the trial-to-quote rate in the journey.
- Usage comes from `scripts/analytics-usage.ts --school <domain> --period month` in hogwarts, a report on attendance, exams and active users. The school's domain is on its CRM record.

## References
- The trial rules and price: {{rates_url}}
- The journey and the trial gate: {{journey_doc_url}}
- The usage report: `scripts/analytics-usage.ts` in hogwarts

## Constraints
- Read the CRM record first: stage, trial start and the last touch.
- Ask {{login}} before running the usage report, because it reads the production database; when it cannot run, report usage as UNMEASURED and never guess it.
- Never invent a price, an extension or a discount; a trial extension is a question for the owner.
- Draft only: send nothing, and write no note until {{login}} says yes.

## Deliverable
- Trial start, days left and the stage now.
- Usage lines from the report, or UNMEASURED with the reason.
- The next step with its date, and whether a quote is due now.
- A touch to the school in its language, marked DRAFT: not sent.

Done when: days left, usage (or UNMEASURED) and the next step with its date are stated, and the touch is drafted.
