---
{
  "id": "tech.infra.health",
  "label": {
    "en": "Red jobs and CI",
    "ar": "الوظائف والفحوص الحمراء"
  },
  "icon": "Activity",
  "when": {
    "intent": "read the infra sub's two numbers: red jobs and red CI"
  },
  "route": "plan",
  "subs": [
    "infra"
  ],
  "gate": null,
  "slots": {
    "login": {
      "context": "login"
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
      "which scheduled runs failed",
      "what failed overnight",
      "failing scheduled runs",
      "what is red",
      "ci is failing"
    ],
    "ar": [
      "المهام الحمراء",
      "ما الذي فشل ليلًا",
      "الفحص الآلي فاشل",
      "ما الأحمر",
      "فشل التكامل المستمر"
    ]
  },
  "next": [
    "tech.infra.deploy",
    "tech.repo.check"
  ]
}
---

## Task
List what is red now across the scheduled jobs, the CI of the main repos and the deploys, for {{login}}, longest red first, so a failing job is fixed before it costs a school or the engine.

## Context
- Today: {{today}}
- Red means a job's last run failed or went stale, a CI workflow on main failed, or a production deploy errored. A job nobody installed on this machine is not red.

## References
- The job table and its reasons: `bash ~/.claude/scripts/runs.sh` (`--json` for the machine form); its policy is `.claude/engine.json` → jobs
- The sweep of deploys, errors, database and CI: `.claude/skills/monitor/SKILL.md`
- The engine and machine health: `.claude/skills/health/SKILL.md`
- CI of a repo: `gh run list --repo databayt/<repo> --branch main --limit 5`

## Constraints
- Read only: re-run no job and restart nothing, because a healing run belongs to the supervisor or to the owner's yes.
- Give each red item the date it went red, because an old red is a different problem from a new one.
- A school-facing outage goes to the incident desk (`support`), not to this list.

## Deliverable
- A table: item, kind (job, CI, deploy), red since, the first error line, the owner repo.
- Two numbers: red jobs and red CI runs now, with last week's if the ledger has them.
- The one item to fix first and the formula for it.

Done when: every red item is listed with its first error, or the list says plainly that nothing is red.
