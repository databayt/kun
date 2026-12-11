---
{
  "id": "tech.web.fix",
  "label": {
    "en": "Fix a broken page",
    "ar": "أصلح صفحة معطلة"
  },
  "icon": "Bug",
  "when": {
    "intent": "a page or flow on a web product is broken"
  },
  "route": "plan",
  "subs": [
    "web"
  ],
  "gate": null,
  "slots": {
    "repo": {
      "context": "repo",
      "default": "hogwarts"
    },
    "page": {
      "ask": "the page or route that breaks (a URL or a path)"
    },
    "symptom": {
      "ask": "what fails and how it shows: error text, steps, who saw it"
    },
    "today": {
      "context": "today"
    }
  },
  "drive": 0.7,
  "weight": 1,
  "role": "start",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "page is broken",
      "broken page",
      "fix the page",
      "page error",
      "website bug",
      "fix the website",
      "page not loading"
    ],
    "ar": [
      "الصفحة لا تعمل",
      "صفحة معطلة",
      "أصلح الصفحة",
      "خطأ في الصفحة",
      "مشكلة في الموقع",
      "الصفحة لا تفتح"
    ]
  },
  "next": ["tech.repo.check", "tech.web.release", "tech.infra.watch"]
}
---

## Task
Fix {{page}} in {{repo}}: {{symptom}}.

## Context
- Repo: {{repo}}
- Page: {{page}}
- What fails: {{symptom}}
- Today: {{today}}

## References
- The block's records (README.md, ISSUE.md, CLAUDE.md under its component folder) and the related issue
- The stack and security floor: https://github.com/databayt/kun/blob/main/docs/STACK.md

## Constraints
- Reproduce it first (on the live page or locally) and name the root cause before changing code.
- Smallest fix that removes the cause; no rewrite of the page.
- Multi-tenant data stays isolated; never touch production data outside the agreed window.

## Deliverable
- The root cause in one line, with the evidence that proves it.
- The fix committed on main with Refs #N, the check that passed, and the page watched live after the deploy.

Done when: the page works live after the deploy and the root cause and evidence are written on the issue.
