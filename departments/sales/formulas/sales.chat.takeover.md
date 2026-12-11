---
{
  "id": "sales.chat.takeover",
  "label": {
    "en": "Take over a chat",
    "ar": "استلم محادثة"
  },
  "icon": "Hand",
  "when": {
    "intent": "take over a school chat from the agent, or give it back"
  },
  "route": "plan",
  "gate": null,
  "slots": {
    "record_id": {
      "ask": "the CRM record id of the school whose chat to take over or give back"
    },
    "action": {
      "choice": [
        "takeover",
        "giveback"
      ],
      "default": "takeover"
    },
    "login": {
      "context": "login"
    },
    "today": {
      "context": "today"
    },
    "funnel_doc_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/docs/funnel.mdx"
    }
  },
  "data": "private",
  "drive": 0.9,
  "weight": 1,
  "role": "next",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "take over the chat",
      "take over a chat",
      "give the chat back",
      "talk to the school myself",
      "hand the chat to a person"
    ],
    "ar": [
      "استلم المحادثة",
      "استلم محادثة",
      "أرجع المحادثة",
      "أتحدث مع المدرسة بنفسي"
    ]
  },
  "next": [
    "sales.reply.log",
    "sales.chat.waiting"
  ]
}
---

## Task
{{action}} the chat of CRM record {{record_id}} for {{login}}: takeover makes a person answer instead of the agent; giveback hands the chat to the agent again.

## Context
- Today: {{today}}
- Every live chat shows its stage and who is answering: the agent or a person. While a person has it, the agent writes nothing in that chat.
- Take over when the school asks for a price, a discount, a date or anything the agent may not promise, or when the tone needs a person.

## References
- The funnel: gates, trial booking and the stall clock: {{funnel_doc_url}}

## Constraints
- Read the chat first and tell {{login}} where it stands before changing who answers.
- A takeover is a yes from {{login}} in this conversation; never take a chat over, or give it back, on someone's behalf.
- Give a chat back only after the last school message has been answered by a person, so the agent does not reply to an old question.
- A school that opted out stays out: no takeover reopens it.
- No names, numbers or message text outside the chat and the CRM; an issue or a note carries the record id only.

## Deliverable
- The chat's stage and mode before and after.
- One line: who answers now, and the next step with its date.

Done when: the chat's mode shows who answers now and the next step has its date.
