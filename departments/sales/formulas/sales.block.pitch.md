---
{
  "id": "sales.block.pitch",
  "label": {
    "en": "Pitch a block",
    "ar": "اعرض بلوكاً"
  },
  "icon": "Presentation",
  "when": {
    "intent": "pitch one product block to a lead, as a WhatsApp message or as demo points"
  },
  "route": "plan",
  "gate": null,
  "subs": [
    "leads",
    "deals"
  ],
  "slots": {
    "today": {
      "context": "today"
    },
    "repo": {
      "context": "repo",
      "default": "hogwarts"
    },
    "block": {
      "context": "block"
    },
    "block_path": {
      "context": "block.path"
    },
    "pitch_kind": {
      "choice": [
        "message",
        "demo"
      ],
      "default": "message"
    },
    "shape": {
      "map": {
        "message": "a short WhatsApp message (3 to 5 lines) the owner could send to the lead",
        "demo": "the demo points: 4 to 6 short bullets, in the order the block would be shown live"
      },
      "of": "pitch_kind"
    },
    "lang": {
      "choice": [
        "ar",
        "en"
      ],
      "default": "ar"
    },
    "language": {
      "map": {
        "ar": "Arabic first, English mirrored",
        "en": "English first, Arabic mirrored"
      },
      "of": "lang"
    },
    "brand": {
      "choice": [
        "Balqalam",
        "Hogwarts",
        "Mkan",
        "Databayt"
      ],
      "default_by_repo": {
        "hogwarts": "Balqalam",
        "mkan": "Mkan",
        "kun": "Databayt"
      },
      "default": "Balqalam"
    },
    "record_id": {
      "ask": "the CRM record id of the lead this pitch is for (leave empty for a general pitch)",
      "default": "none"
    }
  },
  "drive": 0.4,
  "weight": 1,
  "role": "start",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "pitch the block",
      "pitch this block",
      "block pitch"
    ],
    "ar": [
      "اعرض البلوك",
      "عرض البلوك",
      "قدم البلوك"
    ]
  },
  "next": [
    "sales.quote.school"
  ]
}
---

## Task
Prepare the pitch of one product block, {{block}}, for a lead: {{shape}}. Draft for the owner's review; send nothing.

## Context
- Block: {{block}} · code and docs at {{block_path}} · repo {{repo}}
- Lead: CRM record {{record_id}} (read only its stage and its own words; never copy contact details elsewhere)
- Brand: {{brand}} (the name the lead sees)
- Language: {{language}}
- Today: {{today}}

## References
- The block's own code and docs at {{block_path}}: read them first, they are the only source of what the block does.
- The CRM record, when one is named, for what the lead has already said.

## Constraints
- Read the real code and docs of the block before writing a word. Name only what you saw it do.
- Invent no feature and no price. Never quote a number, a discount or a term; for a price the answer is the approved price (the pricing and proposal skills), not this pitch.
- Value before payment: lead with one small real result the lead can picture, not a feature list.
- Nothing is sent. The text is a DRAFT for the owner; nothing is logged as sent.
- If the block's path is empty or unreadable, say so and stop; do not write a pitch from memory.

## Deliverable
- The draft: {{shape}}, in the language above.
- One line naming the files you read to write it.
- The question "Shall I log this on the CRM record?". Nothing is written until the owner says yes.

Done when: the draft pitch is in the reply in the chosen shape and language, the files read are named, and nothing was sent or logged.
