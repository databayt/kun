---
{
  "id": "marketing.case.study",
  "label": {
    "en": "Case study kit",
    "ar": "قصة نجاح"
  },
  "icon": "Award",
  "when": {
    "intent": "turn a paying school into a case study kit for outreach"
  },
  "route": "do",
  "subs": ["campaigns"],
  "gate": null,
  "slots": {
    "school": {
      "ask": "the paying school to tell, as its CRM record id"
    },
    "today": {
      "context": "today"
    },
    "repo": {
      "context": "repo",
      "default": "hogwarts"
    },
    "channel": {
      "choice": [
        "WhatsApp",
        "Facebook",
        "LinkedIn"
      ],
      "default": "WhatsApp"
    },
    "lane_kind": {
      "choice": [
        "case-study"
      ],
      "default": "case-study"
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
  "data": "own",
  "drive": 0.9,
  "weight": 3,
  "role": "start",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "case study",
      "success story",
      "al-ibda case study",
      "client story",
      "proof for outreach",
      "testimonial kit"
    ],
    "ar": [
      "قصة نجاح",
      "دراسة حالة",
      "قصة مدرسة الإبداع",
      "قصة عميل",
      "دليل نجاح للتسويق",
      "شهادة عميل"
    ]
  },
  "next": ["marketing.draft.approve", "marketing.share.kit"]
}
---

## Task
Turn the paying school {{school}} into a Balqalam case study kit for outreach to schools we have never messaged: one {{channel}} message, one post, and a 5-slide carousel outline. Arabic first, English mirrored.

## Context
- The lane ({{lane_kind}}): the tools, model lanes, effort and gates it was built for.

{{recipe}}

- Lane questions (when you ask the owner anything, ask only these; a lane question replaces a generic one about the same choice): {{lane_questions}}
- Brand: Balqalam (school-facing name; never "Hogwarts" in the copy). Repo: {{repo}}. Today: {{today}}.
- The reader is a school owner or principal in Sudan or Saudi Arabia who has never heard of us.
- The kit feeds sales outreach (the never-messaged schools in the CRM), so the call to action is a free one-month trial.

## References
- The school's record: what it uses, since when, how many students. Take facts from the org memory and the production data, never from guesses.
- The price comes from the pricing skill; quote it only if the message needs it, never restate tiers.
- Follow the draft skill for copy rules and the carousel skill for the slide outline.

## Constraints
- Only facts the school would confirm: usage, start date, what changed for them. No invented quote, number or result.
- No real names, faces or data of students or parents. Staff names only with their consent on record.
- Tell it from the school's side: what its week was like, what it doubted, what it did, what it can do now. The school is the one who acts; Balqalam is the help.
- Answer one doubt from the table in content/docs/social/balqalam.mdx. It must fail to make sense if the product is taken out.
- The school must approve the wording before any of it is used. Mark every piece DRAFT until the owner records that yes.
- It stops at a draft; approval and publishing are separate steps.

## Deliverable
- The {{channel}} message (short, one call to action), the post, and the 5-slide outline, each Arabic first with the English mirror.
- The source of every fact, and one question to the owner: send the wording to {{school}} for approval, with one question for it: "What almost stopped you from starting?"

Done when: the message, the post and the 5-slide outline exist, each Arabic first with its English mirror, marked DRAFT, with the source of every fact.
Stops at: the owner's yes on the wording, then {{school}}'s own yes before any of it is used.
