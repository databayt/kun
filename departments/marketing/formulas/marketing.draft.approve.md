---
{
  "id": "marketing.draft.approve",
  "label": {
    "en": "Review the drafts",
    "ar": "راجع المسودات"
  },
  "icon": "ClipboardCheck",
  "when": {
    "intent": "review the drafts that wait for a human yes"
  },
  "route": "do",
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
    "social_doc_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/docs/social/index.mdx"
    }
  },
  "data": "own",
  "drive": 0.8,
  "weight": 2,
  "role": "waiting",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "review the drafts",
      "drafts waiting",
      "review queue",
      "approve the next draft",
      "what waits for approval",
      "stage for review"
    ],
    "ar": [
      "راجع المسودات",
      "المسودات المنتظرة",
      "طابور المراجعة",
      "اعتمد المسودة",
      "ما ينتظر الاعتماد",
      "أرسل للمراجعة"
    ]
  },
  "next": ["marketing.post.publish"]
}
---

## Task
Bring the drafts of brand {{brand}} that wait for a human yes to the review queue, and read each one to the owner.

## Context
- Brand: {{brand}}; today: {{today}}
- A draft is full: Arabic first, English mirrored, with its media.

## References
- Follow the approve skill: the review queue and the signed link.
- The social system: {{social_doc_url}}

## Constraints
- Use the approve skill and stop at its gate. You stage drafts; only the owner records a yes or a no.
- Never approve for the owner and never edit a draft after it is approved — only the owner's recorded yes makes a draft publishable, and a changed draft is no longer the one that was approved.
- No real names, faces or data of students or parents in any draft.

## Deliverable
- A numbered list: draft, channel, one-line summary, and any check it fails against the copy rules.
- A question to the owner: which to approve, change or drop.

Done when: every waiting draft of {{brand}} is listed with its channel, its one-line summary and any copy rule it fails, and the owner has been asked which to approve, change or drop.
Stops at: the owner's yes or no on each draft, recorded in the approve queue.
