---
{
  "id": "tech.game.build",
  "label": {
    "en": "Build a game",
    "ar": "ابنِ لعبة"
  },
  "icon": "Gamepad2",
  "when": {
    "intent": "an approved brief, or one rule of a game, needs to be built"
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
    "part": {
      "ask": "which game and which rule or screen"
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
      "build the game",
      "add a rule to the game",
      "code the game in rust",
      "new level for the game",
      "make the game screen"
    ],
    "ar": [
      "ابن اللعبة",
      "أضف قاعدة إلى اللعبة",
      "برمج اللعبة",
      "مستوى جديد للعبة",
      "شاشة اللعبة"
    ]
  },
  "next": [
    "tech.game.play",
    "tech.game.tune"
  ]
}
---

## Task
Build this part of a game in {{repo}}: {{part}}, one rule at a time, so each rule can be tested and played alone.

## Context
- Repo: {{repo}}
- The part: {{part}}
- Today: {{today}}

## References
- The pattern card: `.claude/patterns/cards/game.md`
- The rust agent: `.claude/agents/rust.md`
- The game's own notes: `game/README.md` in the repo

## Constraints
- Put every speed, time and size in `spec.toml` with where it came from, because a number in the code cannot be tuned or questioned.
- Keep the clock, the screen and chance outside the rules, because the same seed and buttons must give the same game everywhere.
- Write the test with the rule. A new screen also gets a picture that someone looks at.
- Run `cargo test` and `cargo clippy --all-targets -- -D warnings`, then the page's build script, before the commit.

## Deliverable
- The rule and its test on main with Refs #N, and the log of one round that shows it.

Done when: the tests are green, the page's copy is rebuilt, and the log plays the new rule.
