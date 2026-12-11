---
{
  "id": "marketing.post.measure",
  "label": {
    "en": "How did the posts do",
    "ar": "أداء المنشورات"
  },
  "icon": "ChartColumn",
  "when": {
    "intent": "read the numbers of the published posts"
  },
  "route": "quick",
  "subs": ["social"],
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
        "WhatsApp"
      ],
      "default": "Facebook"
    }
  },
  "data": "own",
  "drive": 0.5,
  "weight": 1,
  "role": "next",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "how did the posts do",
      "post performance",
      "social metrics",
      "reach and engagement",
      "did anyone see it",
      "how did the post do"
    ],
    "ar": [
      "أداء المنشورات",
      "كيف كان أداء المنشورات",
      "أرقام المنشورات",
      "الوصول والتفاعل",
      "هل شاهدها أحد",
      "أرقام المنشور"
    ]
  },
  "next": ["marketing.week.plan", "marketing.queue.refill"]
}
---

## Task
Read back how the latest posts of brand {{brand}} did on {{channel}}: reach, engagement and visits.

## Context
- Brand: {{brand}}; channel: {{channel}}; today: {{today}}

## References
- Follow the measure skill: the numbers per post and per channel, and the kill criteria.
- The stock of scheduled posts: `GET /api/machine/social/stock` (weeks left per brand, against the three-week floor).

## Constraints
- Use the measure skill. Numbers only: write no copy and publish nothing.
- Do not judge a post before the data is enough; say "too early" when it is.
- Report only numbers the channel gave; never round up or guess.
- Leave out test posts ("hello world", a pasted prompt) and say how many you left out.
- Conversations with school decision-makers come first, reach second. If nobody counted them, write "not counted", never 0.

## Deliverable
- One line first: real posts published, drafts still waiting, conversations started.
- A table: post, reach, engagement, visits.
- What to do more of and what to stop, only where the data supports it.

Done when: the first line gives real posts published, drafts waiting, conversations started (or "not counted") and the weeks of posts left in stock, and the table has one row per post with its numbers and their dates.
