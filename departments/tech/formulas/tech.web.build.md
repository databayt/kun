---
{
  "id": "tech.web.build",
  "label": {
    "en": "Build a page",
    "ar": "ابنِ صفحة"
  },
  "icon": "LayoutTemplate",
  "when": {
    "intent": "a new page, form or table on a web product"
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
    "what": {
      "ask": "the page and what a person does on it"
    },
    "pattern": {
      "ask": "an existing page to mirror, if there is one"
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
      "new page",
      "build a page",
      "add a page",
      "wire the page",
      "build the ui",
      "add a form",
      "add a table"
    ],
    "ar": [
      "صفحة جديدة",
      "أضف صفحة",
      "ابن صفحة",
      "أضف نموذج",
      "أضف جدول"
    ]
  },
  "next": ["tech.repo.check", "tech.web.release"]
}
---

## Task
Build {{what}} in {{repo}}.

## Context
- Repo: {{repo}}
- Mirror: {{pattern}}
- Today: {{today}}

## References
- The reference codebase and its patterns: https://github.com/databayt/codebase
- The pattern cards: https://github.com/databayt/kun/tree/main/.claude/patterns/cards
- The stack floor: https://github.com/databayt/kun/blob/main/docs/STACK.md

## Constraints
- Mirror the existing page pattern (server content, client form, columns, i18n keys); no new structure.
- Arabic (RTL) and English (LTR) both, from the dictionaries; no hard-coded text.
- shadcn/ui primitives first; nothing new when a component already exists.

## Deliverable
- The page on main with Refs #N, the build green, and screenshots in Arabic and English at desktop and mobile width.

Done when: the page is on main, the build is green and the four screenshots show it in both languages and both widths.
