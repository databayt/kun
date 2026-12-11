---
{
  "id": "marketing.draft.write",
  "label": {
    "en": "Draft a post",
    "ar": "اكتب منشوراً"
  },
  "icon": "PenLine",
  "when": {
    "intent": "write a post for a brand and a channel"
  },
  "route": "do",
  "subs": ["content"],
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
    "channel": {
      "choice": [
        "Facebook",
        "Instagram",
        "LinkedIn",
        "TikTok",
        "WhatsApp",
        "X",
        "Snapchat"
      ],
      "default": "Facebook"
    },
    "topic": {
      "ask": "the topic of the post, in one line"
    },
    "repo": {
      "context": "repo",
      "default": "hogwarts"
    },
    "format": {
      "choice": [
        "post",
        "text-only post",
        "post with an image",
        "post with several images",
        "post with a video",
        "image-only post",
        "video-only post",
        "carousel",
        "reel",
        "story"
      ],
      "default": "post"
    },
    "voice": {
      "choice": [
        "calm",
        "warm",
        "precise"
      ],
      "default": "calm"
    },
    "voice_line": {
      "map": {
        "calm": "calm, trustworthy, outcomes-focused (schools and administrators)",
        "warm": "warm, practical, benefit-first (consumers and merchants)",
        "precise": "precise, technical, generous with detail (developers)"
      },
      "of": "voice"
    }
  },
  "data": "own",
  "drive": 0.7,
  "weight": 2,
  "role": "next",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "draft a post",
      "write a post",
      "write the copy",
      "write the caption",
      "post about",
      "draft the copy"
    ],
    "ar": [
      "اكتب منشورا",
      "اكتب منشور",
      "اكتب منشوراً",
      "صياغة منشور",
      "مسودة منشور",
      "اكتب الكابشن"
    ]
  },
  "next": ["marketing.draft.approve", "marketing.carousel.make"]
}
---

## Task
Write a {{format}} for brand {{brand}} on {{channel}} about: {{topic}}. Arabic first, English mirrored.

## Context
- Brand: {{brand}}; channel: {{channel}}; repo: {{repo}}; today: {{today}}
- Voice: {{voice_line}}.
- Each channel gets its own native shape, not a pasted copy.

## References
- Follow the draft skill: the copy rules and the media brief.
- The brand and voice doctrine: https://github.com/databayt/kun/blob/main/content/docs/brand.mdx

## Constraints
- Use the draft skill. It drafts only: no topic picking, no media rendering, no approval, no publishing.
- Claims only from what the product does; if the topic names a feature, read its code and docs first and cite the file.
- No real names, faces or data of students or parents. No invented number, price or date.

## Deliverable
- The draft: Arabic first, English mirrored, with the media brief, marked DRAFT: not approved.
- The files you read for any claim, and one line: ready for the review queue.

Done when: a {{format}} draft for {{brand}} on {{channel}} exists, Arabic first with the English mirror and the media brief, marked DRAFT: not approved.
Stops at: the owner's yes in the approve queue.
