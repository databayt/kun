---
{
  "id": "rnd.spec.write",
  "label": {
    "en": "Write the spec",
    "ar": "اكتب المواصفات"
  },
  "icon": "FileText",
  "when": {
    "intent": "an approved idea needs a spec posted for the person's approval"
  },
  "route": "do",
  "subs": [
    "product"
  ],
  "gate": null,
  "slots": {
    "issue": {
      "ask": "the idea issue number or link, for example #42"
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
  "drive": 0.8,
  "weight": 1,
  "role": "next",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "write the spec for",
      "spec the approved request",
      "acceptance criteria for",
      "product spec for the request",
      "draft the feature spec"
    ],
    "ar": [
      "اكتب المواصفات لـ",
      "مواصفات المنتج للطلب",
      "معايير القبول لـ",
      "اكتب مواصفة الميزة",
      "جهّز مواصفات الطلب"
    ]
  },
  "next": [
    "rnd.product.review"
  ],
  "effort": "high"
}
---

## Task
Write the spec for {{issue}} in {{product}}: the data model, the file plan and acceptance criteria a builder can test, posted on the issue so {{login}} can approve it and the build can start.

## Context
- Today: {{today}} · repo {{repo}}
- The spec comes after the idea is approved to be worth building and before any plan, schema or code. How it is built belongs to tech.

## References
- The spec skill: `.claude/skills/spec/SKILL.md` (its clarify step lists the gaps before the gate)
- The idea it details: {{issue}}
- The product agent: `.claude/agents/product.md`

## Constraints
- Post the spec as a comment on the issue and never start the plan, schema or code, because the one human approval gate sits between the spec and everything after it.
- Every acceptance criterion is testable by someone who did not write it, because "shipped as specified" is measured against this list.
- Name each gap the spec leaves open as an open question; never fill one with a guess.
- Keep people and schools out of the text; this repo is public.

## Deliverable
- The spec comment on the issue: data model sketch, file plan, refined acceptance criteria, out of scope, open questions.
- The question to the person: approve, or what to change.

Done when: the spec comment is posted on the issue with testable acceptance criteria and the approval question asked.

Stops at: the person's approval of the spec on the issue; nothing after it runs before that yes.
