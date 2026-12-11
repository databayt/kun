---
{
  "id": "ceo.scorecard.read",
  "label": {
    "en": "Read the scorecard",
    "ar": "اقرأ بطاقة الأداء"
  },
  "icon": "Gauge",
  "when": {
    "intent": "every unit's two numbers and exam grade are needed in one table, with what is red"
  },
  "route": "plan",
  "gate": null,
  "slots": {
    "today": {
      "context": "today"
    }
  },
  "drive": 0.8,
  "weight": 1,
  "role": "waiting",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "read the scorecard",
      "company scorecard",
      "which units are red",
      "numbers of every department"
    ],
    "ar": [
      "اقرأ بطاقة الأداء",
      "بطاقة أداء الشركة",
      "أي الأقسام حمراء",
      "أرقام كل الأقسام"
    ]
  },
  "next": [
    "ceo.call.decide"
  ]
}
---

## Task
Read the company scorecard as of {{today}}: each unit's result number, its leading number and its exam grade in one table, and name what is red, so the person sees where the next call is needed.

## Context
- Today: {{today}}
- The north-star number is active paying schools; every other number is read against it.
- A number with no source is shown as UNMEASURED and never guessed.

## References
- Each department's card: the `card.metric` in `departments/<dept>/pack.json` (result, leading, source)
- The scorecard: `node .claude/scripts/scorecard.mjs` (read only)
- The scores: `.claude/scripts/ledger.mjs scores` (read only)
- The exam grade per unit: `.claude/scripts/exam.mjs tree`
- The live state: `~/.claude/state/aware.md`
- The North Star: `docs/NORTH-STAR.md`

## Constraints
- Run the ledger without `--write` and the exam without `--save`, because this is a read and a save would overwrite a baseline.
- Read each number from the source its card names; where the source is missing or stale, write UNMEASURED with the reason, because a guess looks like data.
- Mark a unit red only by a stated rule (a number past its limit, a gate stalled, a grade below the last baseline), because a colour with no rule cannot be argued with.
- Keep amounts and names of people, schools and clients out of the text, because the repo is public; the table shows the figures held in private sources as a status only.

## Deliverable
- One table: unit, result number, leading number, exam grade, status, and the source of each number.
- The red rows, each with the rule that made it red.
- The one call worth making this week, handed to `ceo.call.decide`.

Done when: every unit has a row and each number shows its source or UNMEASURED.
