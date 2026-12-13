---
{
  "id": "sales.jobs.find",
  "label": {
    "en": "Today's matches",
    "ar": "فرص اليوم"
  },
  "icon": "Search",
  "when": {
    "intent": "show today's best matches for Databayt among the eleven opportunity roles"
  },
  "route": "plan",
  "subs": [
    "jobs"
  ],
  "gate": null,
  "slots": {
    "role": {
      "choice": [
        "all",
        "clients",
        "tenders",
        "partners",
        "contracts",
        "grants",
        "programmes",
        "investors",
        "perks",
        "press",
        "talent",
        "scout"
      ],
      "default": "all"
    },
    "today": {
      "context": "today"
    },
    "jobs_doc_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/docs/jobs.mdx"
    }
  },
  "drive": 0.7,
  "weight": 1,
  "role": "start",
  "board": false,
  "record": "none",
  "due": {
    "weekdays": [
      0,
      1,
      2,
      3,
      4
    ]
  },
  "triggers": {
    "en": [
      "today's job matches",
      "job matches today",
      "new matches for me",
      "opportunities to look at today",
      "what is new on the board"
    ],
    "ar": [
      "فرص اليوم",
      "مطابقات اليوم للفرص",
      "ما الجديد في الفرص",
      "فرص مناسبة اليوم"
    ]
  },
  "next": [
    "sales.jobs.apply"
  ]
}
---

## Task
Show the founder today's best matches for Databayt in the role {{role}} (all = every role): the open cards that fit, ranked, so the day's work starts from one list. Read only; apply to nothing.

## Context
- Today: {{today}}
- The roles: clients · tenders · partners · contracts · grants · programmes · investors · perks · press · talent · scout (one page each in the app's docs: Sales → Opportunities).
- Contracts and tenders read the opportunities board; grants and programmes read the funding board; the other roles have no board yet, so say so instead of inventing cards.
- The queue is the board's TO_APPLY cards in the loop's order: Rwanda first, then remote income, then contracts abroad; the nearest deadline wins inside a band, then the score.
- The mode (jobs or contracts) is set in `jobs/loop.config.json`. Read it first: in contracts mode the loop sends no job applications and tenders become bid packets.

## References
- The queue: `node scripts/seek/queue.mjs --limit 10` (add `--summary` for counts per lane and status) in kun
- The jobs skill: `~/.claude/skills/jobs/SKILL.md` · the lane: {{jobs_doc_url}}

## Constraints
- Databayt only. Cards from the founder's own job search belong to his own Seek instance: one count line apart, never in the ranking.
- A school or business lead we would go and find is Leads (`/scrape`), never this list.
- Leave out the platforms that refuse the founder's country (`BLOCKED_PLATFORMS` in `scripts/seek/discover.mjs`), because an application there is a wasted send.
- Read only: send nothing and move no card.

## Deliverable
- A ranked list of at most 10: card id · role · lane · fit · deadline · what it needs · channel.
- One line: the mode now and the card counts per lane.

Done when: the ranked list and the mode line are in the reply and no card moved.
