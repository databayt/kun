---
{
  "id": "tech.game.tune",
  "label": {
    "en": "Tune a game",
    "ar": "اضبط لعبة"
  },
  "icon": "SlidersHorizontal",
  "when": {
    "intent": "a game feels too hard, too slow or wrong and its numbers need changing"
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
    "feel": {
      "ask": "which game, and what feels wrong"
    },
    "today": {
      "context": "today"
    }
  },
  "drive": 0.5,
  "weight": 1,
  "role": "step",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "tune the game",
      "the game is too hard",
      "the game is too slow",
      "change the jump",
      "game difficulty"
    ],
    "ar": [
      "اضبط اللعبة",
      "اللعبة صعبة جدا",
      "اللعبة بطيئة",
      "غيّر القفزة في اللعبة",
      "صعوبة اللعبة"
    ]
  },
  "next": [
    "tech.game.play"
  ]
}
---

## Task
Tune a game in {{repo}}: {{feel}}, by changing numbers and not rules, so the change is small and can be taken back.

## Context
- Repo: {{repo}}
- What feels wrong: {{feel}}
- Today: {{today}}

## References
- The game's numbers: `spec.toml` beside its rules
- The skill: `.claude/skills/game/SKILL.md`

## Constraints
- Turn one number at a time and compare on the same log, because two changes at once explain nothing.
- Never change a number whose source is a measurement without saying so, because then the game stops being what it claims.
- Keep the new value in `spec.toml` with the reason. A value that lives only in the lab is lost.

## Deliverable
- The number before and after, the first frame where the game differs, and the commit with Refs #N.

Done when: the new value is in the file, the tests are green, and the same log was played with both values.
