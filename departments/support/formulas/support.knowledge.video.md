---
{
  "id": "support.knowledge.video",
  "label": {
    "en": "Support video gap",
    "ar": "فيديو دعم ينقص"
  },
  "icon": "Video",
  "when": {
    "intent": "find which support video is missing on the CDN and brief it"
  },
  "route": "plan",
  "subs": [
    "knowledge"
  ],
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
    }
  },
  "data": "private",
  "drive": 0.5,
  "weight": 2,
  "role": "next",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "support video gap",
      "which support video is missing",
      "missing help video",
      "support clips on the cdn"
    ],
    "ar": [
      "أي فيديو دعم ينقص",
      "فيديو دعم ناقص",
      "فيديوهات الدعم",
      "فيديو للمساعدة",
      "مقطع شرح ناقص"
    ]
  },
  "next": ["support.knowledge.gap"]
}
---

## Task
Say which support videos for school {{school}} are missing, by comparing the help guides and the gaps against the clips on the CDN, and brief the most useful one.

## Context
- School: {{school}}; one school per run.
- A video is missing when a guide or a repeated gap has no clip, or the clip no longer matches the screen.
- Today: {{today}}

## References
- The help-center guides and the support clips on the CDN, read through the school-support skill.
- The support department: {{support_doc_url}}

## Constraints
- A brief only: no recording, no publishing in this run. A clip is made through the video department and checked by media-qa.
- No student or parent data in a brief.

## Deliverable
- A table: guide or gap, clip present (yes, no, stale), reason.
- A brief of at most six lines for the single most useful missing clip: the flow, the audience, the language, the length.

Done when: every guide or gap has a clip status and the brief for the one most useful missing clip is written; nothing is recorded or published.
