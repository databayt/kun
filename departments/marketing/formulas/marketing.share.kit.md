---
{
  "id": "marketing.share.kit",
  "label": {
    "en": "Share kit for the team",
    "ar": "حزمة مشاركة للفريق"
  },
  "icon": "Share2",
  "when": {
    "intent": "make one forwardable message and image the team shares from their own WhatsApp"
  },
  "route": "do",
  "subs": ["campaigns"],
  "gate": null,
  "slots": {
    "brand": {
      "choice": [
        "Balqalam",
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
    "today": {
      "context": "today"
    },
    "topic": {
      "ask": "what the message is about, in a few words"
    },
    "repo": {
      "context": "repo",
      "default": "hogwarts"
    },
    "lane_kind": {
      "choice": [
        "share-kit"
      ],
      "default": "share-kit"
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
  "drive": 0.8,
  "weight": 2,
  "role": "next",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "share kit",
      "something the team can forward",
      "whatsapp message to forward",
      "message for the team to share",
      "forwardable post",
      "share on whatsapp"
    ],
    "ar": [
      "حزمة مشاركة",
      "رسالة للفريق ينشرها",
      "رسالة واتساب للمشاركة",
      "شيء نعيد توجيهه",
      "منشور للمشاركة",
      "انشروا على واتساب"
    ]
  },
  "next": ["marketing.draft.approve"]
}
---

## Task
Make one WhatsApp share kit for brand {{brand}} about: {{topic}} — a short message and one image brief that every teammate forwards from their own WhatsApp to the schools and groups they know. Arabic first, English mirrored.

## Context
- The lane ({{lane_kind}}): the tools, model lanes, effort and gates it was built for.

{{recipe}}

- Lane questions (when you ask the owner anything, ask only these; a lane question replaces a generic one about the same choice): {{lane_questions}}
- Brand: {{brand}}; repo: {{repo}}; today: {{today}}.
- Our brand pages have almost no followers; reach comes from people forwarding. The message must read well as a forward from a person, not as an ad.

## References
- Read the code and docs behind every claim in repo {{repo}} and keep the file names.
- Follow the draft skill (WhatsApp copy-out shape) and the higgs or carousel skill for the image brief.

## Constraints
- Pass the forward test before writing (content/docs/social/copy.mdx): name the one person a teammate would send it to and what that person can use the same day, even if they never buy; and it cannot be retold without the product.
- Start from a useful thing (a checklist, a message to copy, a question to ask), not from a feature.
- Under 60 words, one link with UTM tags, one call to action.
- No real names, faces or data of students or parents. No invented number, price or date.
- Never post into a group we do not run (a school's parents group is read-only). Each teammate decides where they forward.
- It stops at a draft; the owner approves before anyone forwards it.

## Deliverable
- The message (Arabic, then English), the image brief, and the UTM link.
- The two forward-test answers, one line each.
- A one-line note for the team on who to forward it to, and a question to the owner: approve for the team?

Done when: the message in Arabic then English, the image brief and the UTM link exist, with the two forward-test answers, marked DRAFT.
Stops at: the owner's yes before the team forwards it.
