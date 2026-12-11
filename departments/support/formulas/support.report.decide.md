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
  "subs": ["desk"],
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
    },
    "lane_kind": {
      "choice": [
        "reports"
      ],
      "default": "reports"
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
  },
  "next": ["support.report.fix"]
}
---

## Task
Show {{login}} the open user reports in one numbered table, so each can be taken or rejected. Change nothing yet.

## Context
- The lane ({{lane_kind}}): the tools, model lanes, effort and gates it was built for.

{{recipe}}

- Lane questions (when you ask the owner anything, ask only these; a lane question replaces a generic one about the same choice): {{lane_questions}}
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

Done when: every open report has a recommendation in the numbered table and the take-or-reject question is asked; no report is closed or worked.

Stops at: the owner's decision on each report.
