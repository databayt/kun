---
{
  "id": "tech.infra.deploy",
  "label": {
    "en": "Deploy a repo",
    "ar": "انشر مستودعًا في الإنتاج"
  },
  "icon": "CloudUpload",
  "when": {
    "intent": "a checked repo should go to production on Cloudflare"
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
    "today": {
      "context": "today"
    },
    "login": {
      "context": "login"
    }
  },
  "drive": 0.8,
  "weight": 2,
  "role": "next",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "push the repo to prod",
      "roll the repo out to users",
      "send the repo to prod",
      "take the repo to prod",
      "put the repo live"
    ],
    "ar": [
      "اطرح المستودع",
      "طرح نسخة المستودع للمستخدمين",
      "ادفع المستودع للمستخدمين",
      "ارفع المستودع للإنتاج",
      "أطلق المستودع"
    ]
  },
  "next": [
    "tech.infra.watch",
    "tech.infra.health"
  ]
}
---

## Task
Take {{repo}} through the production deploy cycle to a verified login on the live hostname, so what was checked is what users get.

## Context
- Repo: {{repo}} · asked by {{login}} · today {{today}}
- The pre-ship gate (`tech.repo.check`) has passed on the tree being deployed.

## References
- The deploy skill (the full Cloudflare cycle, the database restore point, the data steps): `.claude/skills/deploy/SKILL.md`
- Platform mechanics (DNS, crons, logs, the network-reset trap): `.claude/skills/cloudflare/SKILL.md` and `.claude/agents/cloudflare.md`
- Watching it after: `tech.infra.watch`

## Constraints
- Work out the plan and the exact commands first and send nothing until the owner says yes, because a production deploy reaches real users and school data.
- Take the database restore point before any step that touches data, because it is the only way back.
- Never print or commit a secret; read keys from the Keychain, because the repo is public.

## Deliverable
- The plan: platform, commands in order, the restore point, and what could go wrong.
- After the yes: the deploy result and a real login on the live hostname.

Done when: the live hostname answers, a login works, and the deploy is recorded on its issue.

Stops at: the owner's yes before the first production command. Shall I deploy {{repo}}?
