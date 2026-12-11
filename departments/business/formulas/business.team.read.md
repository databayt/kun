---
{
  "id": "business.team.read",
  "label": {
    "en": "Read the team group",
    "ar": "اقرأ قروب الفريق"
  },
  "icon": "MessagesSquare",
  "when": {
    "intent": "the team's group has new agreements and tasks to file"
  },
  "route": "plan",
  "subs": [
    "rhythm"
  ],
  "gate": null,
  "slots": {
    "today": {
      "context": "today"
    }
  },
  "drive": 0.5,
  "weight": 1,
  "role": "next",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "read the team group",
      "what did the team agree",
      "pending team tasks",
      "team promises and questions"
    ],
    "ar": [
      "اقرأ قروب الفريق",
      "ماذا اتفق الفريق",
      "المهام المعلقة من القروب",
      "أسئلة الفريق المسجلة"
    ]
  },
  "next": [
    "business.sprint.check"
  ]
}
---

## Task
Report what the team group loop has read and filed, and the tasks waiting for a yes, so agreed work reaches the sprint and nothing is lost in the chat.

## Context
- Today: {{today}}
- The loop reads the group, a tool-less model classifies, and the script files tasks and records questions. It never posts in the group.

## References
- The team skill: `~/.claude/skills/team/SKILL.md`
- The loop: `.claude/scripts/team-loop.mjs` (`status`, `digest`, `approve`)
- Its switches: `.claude/engine.json` job `$team` (`read`, `issues`)
- Its state, never in git: `~/.claude/state/team/` (`pending.json`, `questions.jsonl`)

## Constraints
- Start with `status`: it shows counts and switches and never message text, because the group holds private talk.
- Never post in the group and never reply to a question there, because the rule since 2026-12-08 is read only; answers go through the app and issues.
- Approve a pending task only after the person says yes to that task, because approval turns it into an issue the team sees.
- Keep message text out of public places; money, contract and people matters go to the private repo.

## Deliverable
- The loop's status: switches, cursor, counts.
- The pending tasks with owner and deliverable, and the questions recorded for the owner.

Done when: the status and the pending list are reported, and each pending task is marked approved or left waiting.
Stops at: the person's yes before `approve` runs.
