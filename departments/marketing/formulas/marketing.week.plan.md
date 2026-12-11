---
{
  "id": "marketing.week.plan",
  "label": {
    "en": "This week's calendar",
    "ar": "تقويم الأسبوع"
  },
  "icon": "CalendarDays",
  "when": {
    "intent": "plan what to publish this week and for which brand"
  },
  "route": "plan",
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
    "social_doc_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/docs/social/index.mdx"
    },
    "lane_kind": {
      "choice": [
        "week"
      ],
      "default": "week"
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
  "drive": 0.7,
  "weight": 2,
  "role": "next",
  "board": true,
  "record": "none",
  "due": {
    "weekdays": [
      0
    ]
  },
  "triggers": {
    "en": [
      "this week's calendar",
      "week calendar",
      "what do we publish this week",
      "plan the week",
      "content calendar",
      "which brand is due"
    ],
    "ar": [
      "تقويم الأسبوع",
      "تقويم هذا الأسبوع",
      "ماذا ننشر هذا الأسبوع",
      "خطة الأسبوع",
      "تقويم المحتوى",
      "أي علامة عليها دور"
    ]
  },
  "next": ["marketing.social.run", "marketing.queue.refill"]
}
---

## Task
Plan what brand {{brand}} publishes this week: the topic, the channel and the day of each slot.

## Context
- The lane ({{lane_kind}}): the tools, model lanes, effort and gates it was built for.

{{recipe}}

- Lane questions (when you ask the owner anything, ask only these; a lane question replaces a generic one about the same choice): {{lane_questions}}
- Brand: {{brand}}; today: {{today}}
- What was already published and what slipped come from the calendar itself.

## References
- Follow the calendar skill: slots per brand, shipped against planned.
- The social system: {{social_doc_url}}

## Constraints
- Use the calendar skill. It plans; it writes no copy, renders no media and publishes nothing.
- A topic comes from something real: a feature that ships, a result, a question people ask. Never invent a number or a date.
- Drafts already waiting for approval fill slots first. Plan a new draft only where none of them fits, and say how many wait.
- Each Balqalam slot names the reader and the one doubt it answers (the table in content/docs/social/balqalam.mdx); do not answer the same doubt twice in a week.
- One slot a week is a share kit: useful to the reader even if they never buy.
- Fewer, better slots beat a full week.

## Deliverable
- A table for the week: day, brand, channel, topic, the reader and the doubt it answers, and what it needs (copy, media, a check).
- What slipped from last week, and the one question for the owner.

Done when: the week has a table of slots (day, brand, channel, topic, the reader and the doubt it answers, what it needs), with what slipped from last week and the one question to the owner.
