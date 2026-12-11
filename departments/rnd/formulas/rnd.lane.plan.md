---
{
  "id": "rnd.lane.plan",
  "label": {
    "en": "New research job",
    "ar": "مهمة بحث جديدة"
  },
  "icon": "FlaskConical",
  "when": {
    "intent": "new rnd work, nothing started yet",
    "project": "any"
  },
  "route": "plan",
  "gate": null,
  "slots": {
    "lane": {
      "choice": [
        "teardown",
        "market",
        "patterns",
        "textbook"
      ],
      "default": "teardown"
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
      "default": "kun"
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
    }
  },
  "drive": 1,
  "weight": 1,
  "role": "start",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "competitor teardown",
      "market research",
      "mine patterns",
      "textbook twin",
      "teardown",
      "new research",
      "mine the patterns"
    ],
    "ar": [
      "تفكيك منافس",
      "بحث السوق",
      "نسخة الكتاب",
      "استخرج الأنماط",
      "بحث جديد"
    ]
  },
  "model": "opus",
  "effort": "high",
  "next": [
    "rnd.competitor.teardown",
    "rnd.market.scan",
    "rnd.curriculum.convert"
  ]
}
---

## Task
Plan a new {{lane}} job for {{repo}} in two turns: first ask the questions that change the work, then, once the answers come back, write the plan. Plan only; change nothing.

## Context
- Repo: {{repo}}
- Subject: {{subject}}
- Today: {{today}}
- The request's settings were already chosen in the app and are given above. Do not ask about them again.
- The lane (this lane's recipe: the tools, model lanes, effort and gates it was built for; the plan follows it, and a step it leaves out is left out):

{{recipe}}

## References
- Memory index: `MEMORY.md` under `~/.claude/projects/` (the kun project memory) (read before researching a topic we already know).
- The research skills: `reverse`, `learn`, `textbook`, `sync`; the `rnd` agent for market work.

## Constraints
- Plan only: no crawl, no write, no conversion run.
- Use the free lanes first; a paid source needs the person's yes.
- List every action that needs the person's yes, each with its exact command.
- Gather read-only first and say in one line what you read.
- Reply in English; write the plan in your reply only, not in a file.

## Deliverable
**Turn 1: questions only.** After the read-only gathering, write one line saying what you read, then end the turn with a `kun-questions` block in the format of `departments/_shared/ask.md`: at most three questions in all that change the work (what exactly to find out and how deep), each option a real choice, the recommended option first with "(Recommended)" at the end of its label. No plan in this turn. Never write the questions as prose.

Lane questions: {{lane_questions}}

Lane questions come first and replace any generic question about the same choice, so the total stays at three; with none listed above, ask only what the request does not already say.

**Turn 2, after the answers:** if an answer opens a new question that changes the work, ask it the same way. Otherwise write a short plan:
- The brief in one line: what, for whom, where it lands.
- Steps as a numbered list: step → tool → model lane → gate (tools and lanes from the recipe above).
- The actions that need the person's yes, each with its exact command.
- The first step and what it produces, ending with the question "Shall I start with ...?". Then stop.

Done when: turn 1 asked its questions in a `kun-questions` block, and after the answers the reply holds the plan with its steps and the actions that need a yes, ending with the question "Shall I start with ...?".
