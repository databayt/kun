---
{
  "id": "support.case.reply",
  "label": {
    "en": "Send the waiting replies",
    "ar": "أرسل الردود المنتظرة"
  },
  "icon": "MessageSquareReply",
  "when": {
    "intent": "draft the replies for the cases that wait for an answer"
  },
  "route": "do",
  "subs": ["desk"],
  "gate": null,
  "slots": {
    "school": {
      "choice": [
        "alabidae"
      ],
      "default": "alabidae"
    },
    "today": {
      "context": "today"
    },
    "support_doc_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/docs/support.mdx"
    },
    "loop_doc_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/docs/support-loop.mdx"
    },
    "reply_style": {
      "choice": [
        "ar_formal",
        "ar_sudanese",
        "en"
      ],
      "default": "ar_formal"
    },
    "reply_language": {
      "map": {
        "ar_formal": "Arabic, formal",
        "ar_sudanese": "Arabic, Sudanese dialect",
        "en": "English"
      },
      "of": "reply_style"
    },
    "gate_mode": {
      "choice": [
        "hold",
        "approved"
      ],
      "default": "hold"
    },
    "gate_rule": {
      "map": {
        "hold": "hold every reply at the send gate; send none",
        "approved": "send only the replies the owner has already approved in this chat; hold the rest"
      },
      "of": "gate_mode"
    },
    "lane_kind": {
      "choice": [
        "reply"
      ],
      "default": "reply"
    },
    "recipe": {
      "lane": "recipe",
      "of": "lane_kind",
      "default": "No lane recipe for this job yet: use the steps below."
    },
    "lane_questions": {
      "lane": "questions",
      "of": "lane_kind",
      "default": "none"
    }
  },
  "data": "private",
  "drive": 0.9,
  "weight": 2,
  "role": "waiting",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "send the waiting replies",
      "waiting replies",
      "answer the school",
      "reply to the school",
      "draft the replies",
      "answer the waiting cases"
    ],
    "ar": [
      "أرسل الردود المنتظرة",
      "الردود المنتظرة",
      "رد على المدرسة",
      "صغ الردود",
      "أجب عن الحالات",
      "ردود الدعم"
    ]
  },
  "next": ["support.ledger.log", "support.kb.record"]
}
---

## Task
Draft the replies for the open cases of school {{school}} that wait for an answer, each one ready for the owner to read.

## Context
- The lane ({{lane_kind}}): the tools, model lanes, effort and gates it was built for.

{{recipe}}

- Lane questions (when you ask the owner anything, ask only these; a lane question replaces a generic one about the same choice): {{lane_questions}}
- School: {{school}}; its config is the file of that name in scripts/support/schools. One school per run.
- Language and tone: {{reply_language}}; calm, short, no promise of a date we do not own.
- Voice: follow departments/support/voice.md (1 to 3 short lines in the asker's language; acknowledge, answer, one next step; never a hand-off line, never a PIN; a guide or a video is its own message after the text).
- Send rule: {{gate_rule}}.
- Today: {{today}}

## References
- Follow the school-support skill: the per-case loop and its hard rules.
- The support department and the loop: {{support_doc_url}} and {{loop_doc_url}}
- Answers come from the knowledge base first; a case with no answer there is marked "needs a person".

## Constraints
- Stop at the school-support send gate. Write each reply to the draft folder the skill names; send nothing.
- A reply goes only to the school's reply chat, never to a person in a direct message.
- No names, phone numbers, PINs or message text in any issue, note or file in this repo; a case is named by its case id.
- Nothing is sent until the owner says yes to that reply, one by one.

## Deliverable
- A numbered list of drafts, each marked DRAFT: not sent, with its case id and the one-line reason for the answer.
- The cases that have no answer yet, as questions for the owner.
- One line saying where the drafts are held.

Done when: every waiting case has a draft marked DRAFT: not sent in the draft folder, and none has been sent.

Stops at: the owner's yes on each reply at the send gate.
