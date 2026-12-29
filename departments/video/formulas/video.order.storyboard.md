---
{
  "id": "video.order.storyboard",
  "label": {
    "en": "Storyboard writing",
    "ar": "كتابة قصة مصورة"
  },
  "icon": "LayoutGrid",
  "when": {
    "intent": "hand the storyboard of the film to one person",
    "project": "open"
  },
  "route": "do",
  "gate": null,
  "slots": {
    "scene": {
      "ask": "the scene or piece this order covers, e.g. the classroom scene, or the whole film"
    },
    "to": {
      "ask": "the login of the person this order is for, e.g. sedon"
    },
    "login": {
      "context": "login"
    },
    "project": {
      "context": "project.id"
    },
    "repo": {
      "context": "repo",
      "default": "hogwarts"
    },
    "brand": {
      "choice": [
        "Balqalam",
        "Hogwarts",
        "Mkan",
        "Databayt",
        "Sajiyah"
      ],
      "default_by_repo": {
        "hogwarts": "Balqalam",
        "mkan": "Mkan",
        "kun": "Databayt",
        "sajiyah": "Sajiyah"
      },
      "default": "Balqalam"
    },
    "script_url": {
      "ref": "03-script/script.md"
    },
    "shotlist_url": {
      "ref": "04-storyboard/shot-list.json"
    },
    "brief_url": {
      "ref": "01-brief/creative-brief.md"
    },
    "brand_kit_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/media/brand-kit.json"
    },
    "schema_url": {
      "value": "https://github.com/databayt/kun/blob/main/.claude/skills/produce/schema/shot-list.schema.json"
    },
    "scene_slug": {
      "slug": "scene"
    }
  },
  "drive": 0.6,
  "weight": 3,
  "role": "next",
  "board": false,
  "record": "issue",
  "triggers": {
    "en": [
      "storyboard order",
      "give the storyboard to",
      "write the shot list for someone"
    ],
    "ar": [
      "اطلب قصة مصورة",
      "اعط القصة المصورة",
      "اكتب قائمة اللقطات لشخص"
    ]
  },
  "next": [
    "video.stage.assets",
    "video.order.capture"
  ]
}
---

## Task
Draft the shot list for {{scene}} from the approved script, as a `shot-list.json` that passes the schema, and return it for review.

## Context
- Work order: Storyboard writing, for {{to}} · ordered by {{login}}
- Film: {{project}} · {{repo}} / {{brand}} (the name the viewer sees)
- Piece: {{scene}}
- The storyboard is a shared stage: one shot list for every version of the film, never one per version.

## References
- Script (the approved one): {{script_url}}
- Existing shot list, if any: {{shotlist_url}}
- Brief: {{brief_url}}
- Brand kit: {{brand_kit_url}}
- Shot-list schema: {{schema_url}}

## Constraints
- Follow the approved script; every scene's words come from it. If the script looks wrong, say so on the issue and do not change it.
- A scene that makes a product claim must have `source.type = capture` (real product UI); a generated or 3D scene must set `illustrative: true`.
- Name only captures that exist; never name a banned file, even to forbid it.
- Use demo-tenant data only, no real student or parent names or photos.
- The order is one piece for one person. If something blocks you, say so on the issue instead of widening the work.

## Deliverable
- `{{scene_slug}}-shot-list.json`: the scenes with source, timing and words, valid against the schema.
- Submit through the Kun app: open this order and press Submit with the files attached. The app uploads them to `work/{{project}}/<issue number>/<file>` on the CDN and posts the receipt on this issue.
- Reply on the issue with one line for the next person: what you did, what is left, anything they must know.

Done when: `{{scene_slug}}-shot-list.json` passes the shot-list schema, is submitted through the Kun app and the order issue sits at status:review with your one-line reply.
