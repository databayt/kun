---
{
  "id": "sales.jobs.followup",
  "label": {
    "en": "Did anyone reply?",
    "ar": "هل رد أحد؟"
  },
  "icon": "MailQuestion",
  "when": {
    "intent": "find out whether anyone replied to the applications and what to chase"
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
    "stale_days": {
      "choice": [
        "7",
        "14",
        "21"
      ],
      "default": "7"
    },
    "login": {
      "context": "login"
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
  "role": "next",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "did anyone reply to my applications",
      "applications waiting for a reply",
      "chase the applications",
      "applied but no answer",
      "any replies on applications"
    ],
    "ar": [
      "هل رد أحد على طلباتي",
      "طلبات بلا رد",
      "تابع طلبات التقديم",
      "ردود التقديم"
    ]
  },
  "next": [
    "sales.jobs.apply",
    "sales.jobs.find"
  ]
}
---

## Task
Find out for {{login}} whether anyone replied to what went out for Databayt in the role {{role}} (all = every role), and which silent ones to chase, so no answer sits unread. Read only; send nothing.

## Context
- Today: {{today}}
- The loop reads replies every 30 minutes (`jobs:inbox`) and sends templated nudges on day 7 and day 14, then archives a silent card on day 21. A card that holds a human answer is never nudged.
- The mode (jobs or contracts) is set in `jobs/loop.config.json`; in contracts mode a bid, not a letter, is what waits for an answer.

## References
- Replies, classified without changing anything: `pnpm jobs:inbox --dry-run` in kun
- The silent cards: `node scripts/seek/queue.mjs --stale --days {{stale_days}}` · the nudges: `pnpm jobs:followup` (a dry run unless `--apply`)
- The jobs skill: `~/.claude/skills/jobs/SKILL.md` · the lane: {{jobs_doc_url}}

## Constraints
- Run the inbox only with `--dry-run`, because a real run moves cards and sends alerts, and the loop already does that.
- List real replies first (interview, offer, a human question); never guess an ambiguous one, because a wrong move freezes the clock on the wrong card.
- Do not send a nudge from here: the loop sends the templated ones, and anything else waits for the founder's yes.

## Deliverable
- The replies found: card id · lane · what kind of reply.
- The silent cards past {{stale_days}} days: card id · days silent · the action planned for it.
- One line: what needs the founder today.

Done when: every reply and every silent card past the limit is listed with its next action, and nothing was sent or moved.
