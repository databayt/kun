---
{
  "id": "video.gate.publish",
  "label": {
    "en": "Approve publishing",
    "ar": "اعتماد النشر"
  },
  "icon": "Send",
  "when": {
    "intent": "a human gate is waiting: publish",
    "project": "open",
    "gate": "publish"
  },
  "route": "do",
  "gate": "publish",
  "slots": {
    "login": {
      "context": "login",
      "ask": "the login of the reviewer who approves this gate",
      "q": {
        "en": "Who is the reviewer (login)?",
        "ar": "من المراجع (اسم الدخول)؟"
      }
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
    "project": {
      "context": "project.id"
    },
    "version": {
      "context": "project.version"
    },
    "variant": {
      "context": "project.focus.0"
    },
    "project_dir": {
      "context": "project.dir"
    },
    "brand_kit_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/media/brand-kit.json"
    },
    "video_url": {
      "argv": [
        "node",
        "~/.claude/skills/produce/scripts/produce.mjs",
        "url",
        "{{project}}",
        "--variant",
        "{{variant}}"
      ],
      "regex": "video\\s+(https?://\\S+)"
    },
    "platform": {
      "choice": [
        "Facebook",
        "Instagram",
        "WhatsApp"
      ],
      "default": "Facebook",
      "q": {
        "en": "Where will it be posted?",
        "ar": "أين سيُنشر؟"
      },
      "choice_ar": [
        "فيسبوك",
        "إنستغرام",
        "واتساب"
      ]
    }
  },
  "drive": 0.9,
  "weight": 2,
  "role": "waiting",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "approve publishing",
      "publish approval"
    ],
    "ar": [
      "اعتمد النشر",
      "اعتماد النشر"
    ]
  },
  "order": [
    "platform"
  ],
  "model": "opus",
  "effort": "high"
}
---

## Task
Walk {{login}} through the publish gate of the film: present the publishing package and its destination, answer questions, and record the decision. The decision is the person's; you never make it.

## Context
- Repo / brand: {{repo}} / {{brand}} (the name the viewer sees)
- Project: {{project}} · version {{version}} · variant: {{variant}}
- Gate: publish (human only)
- Reviewer: {{login}}

## References
- Deliverable under review: `{{project_dir}}/10-publishing/publishing-record.md`
- Brand kit: {{brand_kit_url}}
- Predicted public address: {{video_url}}

## Constraints
- Read `produce status {{project}}` first and confirm the gate really is waiting; if it is not, say so and stop.
- Summarise in plain words: what the person is approving, what changed since the last version, and the risks you see. Do not soften a problem.
- Never run `produce approve`. The person runs it, or tells you "approved" in chat, in which case you show the command and let them run it.

## Deliverable
- A one-screen review: what is here · what I checked · what worries me · my recommendation.
- The exact command to approve: `node ~/.claude/skills/produce/scripts/produce.mjs approve {{project}} --gate publish --version {{version}} --destination {{platform}} --by {{login}}`.
- If the person asks for changes: list them as work for the owning stage and name the stage's formula.

Done when: the publish gate is decided by the person and `produce status {{project}}` shows it approved for the named destination, or the changes they asked for are listed by stage formula.
Stops at: the person's yes at the publish gate; the approve command is theirs to run, and nothing is posted by this formula.
