---
{
  "id": "rnd.idea.capture",
  "label": {
    "en": "Capture a request",
    "ar": "سجّل طلب ميزة"
  },
  "icon": "Lightbulb",
  "when": {
    "intent": "a new feature idea or request needs to become a deduplicated issue"
  },
  "route": "do",
  "subs": [
    "product"
  ],
  "gate": null,
  "slots": {
    "idea": {
      "ask": "the idea or request in one sentence, who asked and why"
    },
    "product": {
      "choice": [
        "hogwarts",
        "mkan",
        "kun",
        "souq",
        "shifa"
      ],
      "default": "hogwarts"
    },
    "login": {
      "context": "login"
    },
    "repo": {
      "context": "repo",
      "default": "kun"
    },
    "today": {
      "context": "today"
    }
  },
  "drive": 0.7,
  "weight": 1,
  "role": "next",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "file this feature request as an issue",
      "turn this request into an issue",
      "triage the new requests",
      "new feature request from",
      "log the request"
    ],
    "ar": [
      "سجّل هذا الطلب كمهمة",
      "حوّل الطلب إلى مهمة",
      "فرز طلبات الميزات",
      "طلب ميزة جديد",
      "نبني هذه الميزة"
    ]
  },
  "next": [
    "rnd.spec.write",
    "rnd.market.scan"
  ],
  "effort": "medium"
}
---

## Task
Capture {{idea}} for {{product}} as one deduplicated GitHub issue with a user story and testable acceptance criteria, so the request is counted, ranked and not lost.

## Context
- Today: {{today}} · asked by {{login}} · product {{product}} (repo {{repo}} when it is the current repo)
- A request for something new reaches here from the support desk, from sales conversations or from the team. A report that something is broken is not an idea: it goes to the support desk.

## References
- The idea skill: `.claude/skills/idea/SKILL.md`
- The issue ledger and its filing script: `.claude/issues.json` · `scripts/issues/ensure.mjs`
- The product agent, for scope and priority: `.claude/agents/product.md`

## Constraints
- Search open and closed issues first and reuse a match, because a duplicate splits the votes that rank the request.
- File through the ledger script with type feature and dept rnd, because an issue outside the ledger earns no points and cannot be accepted.
- Name the requester by role only (a school, a teammate); this repo is public.
- Capture only: no spec, no code, no schema. A request with no clear user is asked back, not guessed.

## Deliverable
- The issue link, with the user story, the acceptance criteria and what is out of scope.
- If a match existed: that issue's link and what was added to it.
- A one-line priority suggestion (P0 to P3) with its reason; the person sets it.

Done when: one open issue exists for the request in the right repo with a user story and acceptance criteria, or an existing match is named and updated.
