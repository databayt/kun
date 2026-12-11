---
{
  "id": "video.voice.waiting",
  "label": {
    "en": "Voice waiting",
    "ar": "تعليق صوتي ينتظر"
  },
  "icon": "Mic",
  "when": {
    "intent": "list the films waiting for narration and how the audio stages did at QA"
  },
  "route": "plan",
  "subs": [
    "voiceover"
  ],
  "gate": null,
  "slots": {
    "login": {
      "context": "login"
    },
    "today": {
      "context": "today"
    },
    "repo": {
      "context": "repo",
      "default": "hogwarts"
    }
  },
  "drive": 0.4,
  "weight": 1,
  "role": "next",
  "board": false,
  "record": "none",
  "due": {
    "weekdays": [
      0
    ]
  },
  "triggers": {
    "en": [
      "films waiting for narration",
      "films needing a voiceover",
      "films with no narration yet",
      "films still without narration"
    ],
    "ar": [
      "أفلام تنتظر تعليق صوتي",
      "أفلام تحتاج تعليق",
      "طابور التعليق الصوتي",
      "من ينتظر الصوت"
    ]
  },
  "next": [
    "video.stage.audio",
    "video.order.voice"
  ],
  "model": "sonnet",
  "effort": "medium"
}
---

## Task
State the voiceover sub's two numbers for {{login}}: the films waiting for their voice, and the audio stages that passed QA, each with the one move that would raise it.

## Context
- Today: {{today}} · repo {{repo}}
- A film waits for voice when its signed script exists and its next stage is audio, or when a voice work order is open and not yet submitted. The narration is a stock voice, or a consented house voice only.
- An audio stage passes QA when the film's QA report for that version, written with the `media-qa` agent (loudness, levels, line timing), records a pass.

## References
- The film list with each next stage: `node ~/.claude/skills/produce/scripts/produce.mjs list --json`
- One film's voice record: `node ~/.claude/skills/produce/scripts/produce.mjs status <ID> --json` (the `voice` field) and its `09-quality/qa-report.md`
- The voice tool and its consent state: `node ~/.claude/skills/edit/scripts/media/voice.mjs status`
- The formulas that move a film on: `video.stage.audio`, `video.order.voice`

## Constraints
- Take every number from the ledger and the QA reports, and show films by project ID only, because this repo is public.
- Read only: record no voice and change no consent, because a voice is made only with the speaker's recorded yes.
- Where a QA report does not exist yet, count the audio stage as not yet checked, not as passed.

## Deliverable
- A table: film ID · next stage · voice state (waiting, in an order, done) · QA verdict for audio.
- Two lines: films waiting for voice, and audio stages that passed QA out of those checked, with last week's value when it is known.
- The one move for the week, named by its formula.

Done when: both numbers are stated with the films behind them, or marked UNMEASURED with the reason, and the one move is named.
