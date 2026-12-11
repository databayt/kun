---
{
  "id": "tech.quality.security",
  "label": {
    "en": "Security pass",
    "ar": "فحص أمني"
  },
  "icon": "ShieldAlert",
  "when": {
    "intent": "a repo or file needs a security pass: OWASP, dependencies, auth and exposure"
  },
  "route": "plan",
  "subs": [
    "quality"
  ],
  "gate": null,
  "slots": {
    "repo": {
      "context": "repo",
      "default": "hogwarts"
    },
    "scope": {
      "choice": [
        "full",
        "deps",
        "auth"
      ],
      "default": "full"
    },
    "today": {
      "context": "today"
    }
  },
  "drive": 0.6,
  "weight": 1,
  "role": "next",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "scan for vulnerabilities",
      "dependency vulnerabilities",
      "owasp check",
      "are we vulnerable",
      "check the dependencies for holes"
    ],
    "ar": [
      "افحص الثغرات",
      "ثغرات الاعتماديات",
      "هل نحن معرضون للاختراق",
      "فحص أمني للمستودع",
      "افحص أمان المستودع"
    ]
  },
  "next": [
    "tech.quality.signed",
    "tech.repo.check"
  ]
}
---

## Task
Run the {{scope}} security pass on {{repo}} and rank what it finds, so the exposed things are fixed before a school or an attacker finds them.

## Context
- Repo: {{repo}} · scope: {{scope}} · today {{today}}
- The pass covers injection, authentication and access control (including tenant isolation), exposed secrets, input handling and dependencies against the stack's security floor.

## References
- The security skill: `.claude/skills/security/SKILL.md`
- The guardian agent (security, performance budgets, dependency health): `.claude/agents/guardian.md`
- The stack and its security floor: `docs/STACK.md`
- The scheduled scan of the main repo: the CodeQL workflow in databayt/hogwarts

## Constraints
- Read and report only; change no code in this order, because a fix to auth or data access needs its own review.
- Put no exploit detail, secret value or school data in an issue or comment, because this org's repos are public.
- Rank each finding by who could reach it and what they would get, because a long flat list hides the one that matters.

## Deliverable
- Findings ranked high to low, each with file and line, the cause, and the smallest fix.
- A one-line verdict: nothing blocking, or the blockers named.

Done when: every finding is ranked with its file and fix, or the report says plainly that nothing was found in the scope.
