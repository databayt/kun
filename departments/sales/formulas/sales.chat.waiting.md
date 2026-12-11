---
{
  "id": "sales.chat.waiting",
  "label": {
    "en": "Chats waiting",
    "ar": "محادثات تنتظر"
  },
  "icon": "MessagesSquare",
  "when": {
    "intent": "list the school conversations waiting for a person"
  },
  "route": "plan",
  "subs": [
    "chat"
  ],
  "gate": null,
  "slots": {
    "limit": {
      "choice": [
        "10",
        "5",
        "20"
      ],
      "default": "10"
    },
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
  "drive": 1,
  "weight": 2,
  "role": "next",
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
      "chats waiting for a person",
      "conversations waiting",
      "unanswered school chats",
      "chats waiting on me",
      "who is waiting for an answer"
    ],
    "ar": [
      "المحادثات التي تنتظر شخصا",
      "المحادثات التي تنتظر الرد",
      "المحادثات بلا رد",
      "من ينتظر إجابة"
    ]
  },
  "next": [
    "sales.chat.takeover",
    "sales.chat.qualify",
    "sales.reply.log"
  ]
}
---

## Task
List the school conversations that are waiting for a person right now, at most {{limit}}, longest wait first, so {{login}} answers each reply before the school goes cold. Read only; answer nothing.

## Context
- Today: {{today}} · repo {{repo}}
- A conversation needs a person when a school replied and nobody answered, when the agent hit a price, discount or date question it may not answer, or when a touch 3 or later is drafted and waiting.
- The list is `~/.claude/state/sales/today.json`, written by the daily sales job (rows of kind reply, draft, stall and warm), together with the live chats the funnel agent reads from the CRM.

## References
- The list: `~/.claude/state/sales/today.json` · its writer: `scripts/funnel/today.ts` in hogwarts
- The funnel agent: `.claude/agents/funnel.md`

## Constraints
- A reply unanswered for more than two days comes first, because it is the cheapest conversion lost.
- Show schools as CRM record ids only, because this repo is public; leave payment rows to `sales.payment.due`.
- Do not answer, send or change who answers: taking a chat over is `sales.chat.takeover`.

## Deliverable
- A numbered table: CRM record id · kind · hours waiting · who answers now (agent or person) · what it waits for.
- One line: the oldest wait and the next move for it.

Done when: the table shows every waiting conversation up to the limit with its wait time, or says plainly that none is waiting.
