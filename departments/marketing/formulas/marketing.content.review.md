---
{
  "id": "marketing.content.review",
  "label": {
    "en": "Draft quality this week",
    "ar": "جودة المسودات"
  },
  "icon": "ClipboardList",
  "when": {
    "intent": "read the content sub's two numbers: drafts approved first time and drafts waiting"
  },
  "route": "plan",
  "subs": ["content"],
  "gate": null,
  "slots": {
    "today": {
      "context": "today"
    },
    "social_doc_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/docs/social/index.mdx"
    }
  },
  "data": "own",
  "drive": 0.6,
  "weight": 1,
  "role": "next",
  "board": false,
  "record": "none",
  "due": {
    "weekdays": [5]
  },
  "triggers": {
    "en": [
      "drafts approved first time",
      "first time approval rate",
      "how good were the drafts",
      "how many drafts were approved as written",
      "content quality numbers"
    ],
    "ar": [
      "المسودات المعتمدة من أول مرة",
      "نسبة اعتماد المسودات",
      "كم مسودة اعتمدت كما هي",
      "جودة المسودات"
    ]
  },
  "next": [
    "marketing.draft.approve",
    "marketing.draft.write"
  ]
}
---

## Task
State the content sub's two numbers for {{today}}: the share of drafts approved first time, and the drafts waiting for a yes, each with the previous week's value and the one habit in the copy that most often costs a yes.

## Context
- Today: {{today}}. A draft counts as approved first time when its row reached `consumed` at turn 1, with no refinement turn and no dismissal before it.
- The waiting number is the drafts in `answered`, per brand, with the age of the oldest.
- This is the content line of the Friday review, read beside the weekly social digest.

## References
- The draft queue: the `SocialDraftRequest` table (`status`, `turn`, `dismissReason`), read through `node scripts/social-digest.mjs --dry-run` for the waiting drafts and the dismissal reasons, and `node scripts/social-drafts.mjs lessons` for what reviewers refused.
- The draft skill and its copy rules: `content/docs/social/copy.mdx`. The social system: {{social_doc_url}}

## Constraints
- Take every number from the queue rows and give the window you counted; when the queue holds fewer than five decided drafts in the window, say "too few to judge", because a rate over two drafts reads as a trend that is not there.
- Read only: write no copy, approve nothing and dismiss nothing, because approving is the owner's step.
- Count drafts, never name a person who asked or approved, because this repo is public.

## Deliverable
- Two lines: drafts approved first time (as a count over decided drafts) and drafts waiting (with the oldest age), each with last week's value.
- The dismissal reasons that repeat, most common first, and the one habit to break.

Done when: both numbers are stated with their window and last week's values, or marked "too few to judge" with the count, and the one habit is named.
