---
{
  "id": "image.page.shoot",
  "label": {
    "en": "Shoot a page",
    "ar": "صوّر صفحة"
  },
  "icon": "Camera",
  "when": {
    "intent": "take stills of a real product page or flow, or re-shoot one that went stale"
  },
  "route": "do",
  "subs": [
    "screenshots"
  ],
  "gate": null,
  "slots": {
    "target": {
      "ask": "the route(s) or the flow name to shoot"
    },
    "role": {
      "choice": [
        "admin",
        "teacher",
        "student",
        "guardian",
        "accountant",
        "staff"
      ],
      "default": "admin",
      "q": {
        "en": "Which role?",
        "ar": "أي دور؟"
      }
    },
    "repo": {
      "context": "repo",
      "default": "hogwarts"
    },
    "login": {
      "context": "login"
    },
    "today": {
      "context": "today"
    }
  },
  "drive": 0.7,
  "weight": 2,
  "role": "start",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "shoot the page",
      "shoot this flow",
      "take stills of the flow",
      "re-shoot the page",
      "shoot these pages"
    ],
    "ar": [
      "صوّر الصفحة",
      "صوّر هذا المسار",
      "أعد تصوير الصفحة",
      "خذ لقطات للمسار"
    ]
  },
  "next": [
    "image.pack.review",
    "image.screenshots.stale"
  ],
  "model": "sonnet",
  "effort": "medium"
}
---

## Task
Shoot {{target}} of {{repo}} as stills as {{role}}, framed like the founder's laptop, so a real picture of the product exists for media-qa and for the pages that show it.

## Context
- Today: {{today}} · asked by {{login}}
- `node ~/.claude/skills/shoot/scripts/shoot.mjs <paths>` for routes, or `--flow <name>` for a flow; it runs headless on the demo tenant and logs in by itself. The frame is a 1210x686 viewport at density 2.5.
- Stills land in `~/media/{{repo}}/`: a page as `page/<slug>-<locale>.png`, a flow as `<flow>/NN-<step>-<locale>.png`. A re-shoot under the same name overwrites.
- Before a localhost host, check which repo holds port 3000.

## References
- The shoot skill, its frame, naming and library layout: `.claude/skills/shoot/SKILL.md`
- Flows: `flows/<repo>/<flow>.mjs`
- The stale list that says what to re-shoot: `image.screenshots.stale`

## Constraints
- Demo-tenant data only, because a still is public proof and a real student or parent in a frame is a breach.
- Never fake the zoom with CSS and never edit pixels; a wrong-looking frame is re-taken, because the framing is the house standard.
- Leave out `--publish`: pushing a still to the CDN and the docs manifest puts it in front of people and waits for media-qa and {{login}}'s yes.
- Keep one file per still, the same name, no variants.

## Deliverable
- The files shot, each opened and read, and the folder path.
- Any flow that failed, with the step it stopped on.
- A closing question: "Shall I run media-qa over these stills?"

Done when: every asked page or flow has its stills saved under `~/media/{{repo}}/` at the house frame, each was read by eye, and none was published.
Stops at: {{login}}'s yes before `--publish`.
