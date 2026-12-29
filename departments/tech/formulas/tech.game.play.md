---
{
  "id": "tech.game.play",
  "label": {
    "en": "Play a game",
    "ar": "جرّب لعبة"
  },
  "icon": "Play",
  "when": {
    "intent": "a game or a change to it needs to be played and judged"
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
    "game": {
      "ask": "which game, and what to look at"
    },
    "today": {
      "context": "today"
    }
  },
  "drive": 0.5,
  "weight": 1,
  "role": "check",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "play the game",
      "playtest the game",
      "try the game in the lab",
      "is the game fun",
      "test the game by playing"
    ],
    "ar": [
      "جرب اللعبة",
      "العب اللعبة وقيمها",
      "اختبر اللعبة باللعب",
      "هل اللعبة ممتعة",
      "تجربة اللعبة في المختبر"
    ]
  },
  "next": [
    "tech.game.tune",
    "tech.game.build"
  ]
}
---

## Task
Play {{game}} in the lab of {{repo}} and say what a player would feel, so the next change answers something seen and not guessed.

## Context
- Repo: {{repo}}
- The game: {{game}}
- Today: {{today}}

## References
- The skill: `.claude/skills/game/SKILL.md`, the part about the lab

## Constraints
- Use the game's tools only and leave the code alone, because reading the rules hides what a player cannot know.
- Look at a picture before any word about how it looks.
- Name the frame for every finding, because a finding without a frame cannot be played again.
- Say that no person has played it, unless one has, because an agent's round proves the rules and never the fun.

## Deliverable
- What worked, what was unclear, and what to change first, with the log of the round.

Done when: a round was finished or the reason it could not be is named, and the log is in the answer.
