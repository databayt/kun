---
{
  "id": "support.report.decide",
  "label": {
    "en": "Take or reject the reports",
    "ar": "اقبل أو ارفض البلاغات"
  },
  "icon": "ListChecks",
  "when": {
    "intent": "decide on the open user reports"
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
    "support_doc_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/docs/support.mdx"
    }
  },
  "data": "own",
  "drive": 0.7,
  "weight": 2,
  "role": "waiting",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "take or reject the reports",
      "open reports",
      "what did the team report",
      "list the reports",
      "show the reports",
      "decide the reports"
    ],
    "ar": [
      "اقبل أو ارفض البلاغات",
      "البلاغات المفتوحة",
      "اعرض البلاغات",
      "ماذا بلغ الفريق",
      "قائمة البلاغات",
      "البلاغات"
    ]
  }
}
---

## Task
Show {{login}} the open user reports in one numbered table, so each can be taken or rejected. Change nothing yet.

## Context
- The report queue is the GitHub issues labelled report across the databayt repos.
- Order: accepted first, then verified, team, needs a person, low confidence, old ones last.
- Today: {{today}}

## References
- Follow the report skill: the table, the take and reject choices, the fix step.
- The support department: {{support_doc_url}}

## Constraints
- Use the report skill and stop at its decision gate: a report is worked only after the owner has accepted it.
- A rejection is a close as not planned, with a one-line reason for the reporter; never close without one.
- No names or personal data in the table beyond the issue link.

## Deliverable
- The numbered table: issue link, repo, one-line problem, lane, and your recommendation (take or reject, with the reason).
- A question to the owner: which numbers to take and which to reject.
