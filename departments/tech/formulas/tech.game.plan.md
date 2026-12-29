---
{
  "id": "tech.game.plan",
  "label": {
    "en": "Plan a game",
    "ar": "خطّط لعبة"
  },
  "icon": "Lightbulb",
  "when": {
    "intent": "a new game, or a large addition to one, needs a brief before any code"
  },
  "route": "plan",
  "subs": [
    "game"
  ],
  "gate": null,
  "slots": {
    "repo": {
      "context": "repo",
      "default": "sajiyah"
    },
    "idea": {
      "ask": "the game in one sentence, and the age of who plays it"
    },
    "today": {
      "context": "today"
    }
  },
  "drive": 0.5,
  "weight": 1,
  "role": "start",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "plan a new game",
      "write a game brief",
      "design a game",
      "game idea for children",
      "brief for the next game"
    ],
    "ar": [
      "خطط لعبة جديدة",
      "اكتب فكرة لعبة",
      "صمم لعبة",
      "فكرة لعبة للأطفال",
      "موجز اللعبة القادمة"
    ]
  },
  "next": [
    "tech.game.build"
  ]
}
---

## Task
Write the one-page brief of a game for {{repo}}: {{idea}}, so the owner can say yes or no before anyone writes code.

## Context
- Repo: {{repo}}. The engine is in `game/`, and its README names the crates.
- The idea: {{idea}}
- Today: {{today}}

## References
- The skill: `.claude/skills/game/SKILL.md`
- The pattern card: `.claude/patterns/cards/game.md`

## Constraints
- One page, because a long brief is not read: name, world, age, the first minute, the levels, what one round teaches the hand, where it is shown.
- Name the one thing that is fun before any lesson, because a game that is not fun is not played twice.
- Say what is ours: a known game may lend its rules, never its name, art, sound or code.
- Write no code, because the build waits for the owner's yes.

## Deliverable
- The brief on the issue, with the open questions at the end.

Done when: the brief is on the issue and it says what the player does in the first ten seconds.
