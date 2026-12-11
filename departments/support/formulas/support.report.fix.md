---
{
  "id": "support.report.fix",
  "label": {
    "en": "Fix the accepted reports",
    "ar": "أصلح البلاغات المقبولة"
  },
  "icon": "Wrench",
  "when": {
    "intent": "fix the user reports a decision-maker has accepted"
  },
  "route": "do",
  "subs": [
    "desk"
  ],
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
  "data": "private",
  "drive": 0.8,
  "weight": 2,
  "role": "next",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "fix the accepted reports",
      "fix accepted",
      "what is being fixed",
      "reports in progress",
      "work the accepted reports"
    ],
    "ar": [
      "أصلح المقبول",
      "أصلح البلاغات المقبولة",
      "ما قيد الإصلاح",
      "البلاغات قيد الإصلاح",
      "نفّذ إصلاح المقبول"
    ]
  },
  "next": ["support.report.decide"]
}
---

## Task
Fix the open user reports that {{login}} has accepted, one by one, and say what is still being fixed.

## Context
- Only reports marked accepted or verified are worked; the queue is the GitHub issues labelled report across the databayt repos.
- Today: {{today}}

## References
- Follow the report skill: read, verify, fix, build, push, close.
- The support department: {{support_doc_url}}

## Constraints
- Never work a report no decision-maker has accepted. Every commit names its issue (Refs #N), on main.
- No names or personal data in a commit, a comment or an issue; a report is named by its issue link.

## Deliverable
- A table: issue link, repo, state (queued, fixing, in review, done), the commit.
- One line for the owner: what is waiting for his yes.

Done when: every accepted report is in the table with its state and commit, and each commit names its issue on main.
