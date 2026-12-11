---
{
  "id": "marketing.post.publish",
  "label": {
    "en": "Publish the approved posts",
    "ar": "انشر المعتمد"
  },
  "icon": "Send",
  "when": {
    "intent": "deliver the approved posts to their channels"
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
  "weight": 1,
  "role": "waiting",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "publish the approved posts",
      "publish the approved",
      "post the approved",
      "send out the approved",
      "publish the post",
      "deliver the approved posts"
    ],
    "ar": [
      "انشر المعتمد",
      "انشر المنشورات المعتمدة",
      "انشر المنشور",
      "ابعت المعتمد",
      "أرسل المنشورات المعتمدة",
      "نشر المعتمد"
    ]
  },
  "next": ["marketing.post.measure"]
}
---

## Task
Publish the approved drafts of brand {{brand}} to their channels, now or on the schedule each one carries.

## Context
- Brand: {{brand}}; today: {{today}}
- Only a draft with a recorded yes may go.

## References
- Follow the publish skill: verify the gate, then deliver.
- The social system: {{social_doc_url}}

## Constraints
- Use the publish skill. It refuses without a recorded yes; if a draft has none, skip it and say so.
- Publish nothing that was changed after its approval.
- Delivery goes through the publish skill only, never by hand.

## Deliverable
- A table: draft, channel, published or skipped, and the reason for a skip.
- The link of each live post.

Done when: every approved draft of {{brand}} is published or skipped with its reason, and each live post has its link.
Stops at: the recorded yes of the owner on each draft; a draft without one is skipped, never sent.
