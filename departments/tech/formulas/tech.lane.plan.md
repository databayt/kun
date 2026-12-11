---
{
  "id": "tech.lane.plan",
  "label": {
    "en": "New engineering job",
    "ar": "مهمة هندسية جديدة"
  },
  "icon": "Wrench",
  "when": {
    "intent": "new tech work, nothing started yet",
    "project": "any"
  },
  "route": "plan",
  "gate": null,
  "slots": {
    "lane": {
      "choice": [
        "bug",
        "feature",
        "qa",
        "deploy",
        "speed",
        "security"
      ],
      "default": "bug"
    },
    "recipe": {
      "lane": "recipe",
      "of": "lane",
      "default": "No lane recipe for this lane yet: use the generic plan below."
    },
    "lane_questions": {
      "lane": "questions",
      "of": "lane",
      "default": "none"
    },
    "repo": {
      "context": "repo",
      "default": "hogwarts"
    },
    "subject": {
      "ask": "what it is about, in a few words (optional)",
      "default": "none",
      "q": {
        "en": "What is it about?",
        "ar": "عن ماذا؟"
      }
    },
    "today": {
      "context": "today"
    },
    "env": {
      "choice": [
        "preview",
        "production"
      ],
      "default": "preview",
      "q": {
        "en": "Prod or preview?",
        "ar": "إنتاج أم معاينة؟"
      },
      "choice_ar": [
        "معاينة",
        "الإنتاج"
      ]
    }
  },
  "drive": 1,
  "weight": 1,
  "role": "start",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "build a feature",
      "deploy",
      "fix a bug",
      "qa a block",
      "security audit",
      "speed audit",
      "new bug",
      "report a bug",
      "new feature",
      "qa this block",
      "deploy this repo",
      "performance audit",
      "audit security"
    ],
    "ar": [
      "أصلح خطأ",
      "ابنِ ميزة",
      "افحص كتلة",
      "انشر",
      "تدقيق السرعة",
      "تدقيق الأمان",
      "مهمة هندسية"
    ]
  },
  "model": "opus",
  "effort": "high",
  "next": ["tech.web.fix", "tech.web.build", "tech.quality.run"]
}
---

## Task
Plan a new {{lane}} job for {{repo}} in two turns: first ask the questions that change the work, then, once the answers come back, write the plan. Plan only; change nothing.

## Context
- Repo: {{repo}}
- Subject: {{subject}}
- Environment (deploys): {{env}}
- Today: {{today}}
- The request's settings were already chosen in the app and are given above. Do not ask about them again.
- The lane (this lane's recipe: the tools, model lanes, effort and gates it was built for; the plan follows it, and a step it leaves out is left out):

{{recipe}}

## References
- Stack versions and the security floor: https://github.com/databayt/kun/blob/main/docs/STACK.md
- The repo's own `.claude/CLAUDE.md` and rules: read them before proposing edits.
- Reference patterns: /Users/abdout/codebase (check before inventing).

## Constraints
- Plan only: no edit, no commit, no deploy.
- Read the repo's CLAUDE.md first; Next.js here has breaking changes, so read `node_modules/next/dist/docs/` before proposing code.
- List every action that needs the person's yes, each with its exact command.
- Gather read-only first and say in one line what you read.
- Reply in English; write the plan in your reply only, not in a file.

## Deliverable
**Turn 1: questions only.** After the read-only gathering, write one line saying what you read, then end the turn with a `kun-questions` block in the format of `departments/_shared/ask.md`: at most three questions in all that change the work (which repo and route, and how severe), each option a real choice, the recommended option first with "(Recommended)" at the end of its label. No plan in this turn. Never write the questions as prose.

Lane questions: {{lane_questions}}

Lane questions come first and replace any generic question about the same choice, so the total stays at three; with none listed above, ask only what the request does not already say.

**Turn 2, after the answers:** if an answer opens a new question that changes the work, ask it the same way. Otherwise write a short plan:
- The brief in one line: what, for whom, where it lands.
- Steps as a numbered list: step → tool → model lane → gate (tools and lanes from the recipe above).
- The actions that need the person's yes, each with its exact command.
- The first step and what it produces, ending with the question "Shall I start with ...?". Then stop.

Done when: turn 1 is a `kun-questions` block with no plan, or turn 2 is a plan that names each action needing a yes and ends with the question.
