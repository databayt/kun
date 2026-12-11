---
{
  "id": "tech.infra.watch",
  "label": {
    "en": "Watch production",
    "ar": "راقب الإنتاج"
  },
  "icon": "Eye",
  "when": {
    "intent": "a deploy just landed and must be confirmed healthy in production"
  },
  "route": "plan",
  "subs": [
    "infra"
  ],
  "gate": null,
  "slots": {
    "repo": {
      "context": "repo",
      "default": "hogwarts"
    },
    "url": {
      "ask": "the live page to watch (a URL)",
      "default": "the repo's home page"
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
      "is the site up after the push",
      "look at the live page",
      "smoke test the site",
      "verify the latest push",
      "check the live site"
    ],
    "ar": [
      "تحقق من النشر الأخير",
      "فحص ما بعد النشر",
      "افحص الموقع المباشر",
      "هل نجح النشر الأخير",
      "اختبار سريع للإنتاج"
    ]
  },
  "next": [
    "tech.infra.health",
    "tech.web.fix"
  ]
}
---

## Task
Confirm the latest deploy of {{repo}} is healthy at {{url}}: a screenshot, console and network errors, and one real interaction, so a broken release is found by us and not by a school.

## Context
- Repo: {{repo}} · page: {{url}} · today {{today}}
- This order observes; it never fixes code.

## References
- The watch skill: `.claude/skills/watch/SKILL.md`
- A repo with a `wrangler.jsonc` runs on Cloudflare: logs and crons are in `.claude/skills/cloudflare/SKILL.md`
- The browser MCP, headless, for the screenshot

## Constraints
- Use the headless browser and open no window, because a page flying across the screen interrupts the owner.
- Read only: no commit, no redeploy, no rollback, because a rollback is a production change that waits for the owner's yes.
- Sign in only with a demo or test account, because a real user's session is not ours to use.

## Deliverable
- The screenshot, the console and network errors (or none), and the interaction tried.
- A verdict: healthy or broken, with the first failing item and the formula that fixes it (`tech.web.fix`).

Done when: the verdict is stated with the screenshot and the error lists, and a broken result names its next step.
