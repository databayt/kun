---
{
  "id": "image.slides.render",
  "label": {
    "en": "Render the slides",
    "ar": "ارسم الشرائح"
  },
  "icon": "GalleryHorizontal",
  "when": {
    "intent": "render the slides of a deck that already exists, or of a draft that waits for slides"
  },
  "route": "do",
  "subs": [
    "graphics"
  ],
  "gate": null,
  "slots": {
    "deck": {
      "ask": "the deck as brand/slug, or the id of the waiting draft"
    },
    "sizes": {
      "choice": [
        "1080x1350",
        "1080x1080",
        "1080x1920",
        "1200x630"
      ],
      "default": "1080x1350",
      "q": {
        "en": "Which size?",
        "ar": "أي مقاس؟"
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
  "role": "next",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "render the deck",
      "render a waiting draft",
      "the deck needs rendering",
      "render the deck at every size",
      "render the written deck"
    ],
    "ar": [
      "ارسم الشرائح",
      "رندر الشرائح",
      "شرائح للمسودة المنتظرة",
      "المسودة تحتاج شرائح"
    ]
  },
  "next": [
    "image.pack.review"
  ],
  "model": "sonnet",
  "effort": "medium"
}
---

## Task
Render the slides of the deck {{deck}} at {{sizes}} in both languages and return them with their captions, so marketing can put them in front of the approval queue.

## Context
- Today: {{today}} · repo: {{repo}} · asked by {{login}}
- The words are marketing's: the deck exists already (written by `marketing.carousel.make` or by the queue refill). This formula only renders and returns.
- Drafts that wait for slides are listed with `node scripts/social-drafts.mjs waiting --brand <id>`.
- The renderer needs kun's dev server on port 3000 and system Chrome; it starts neither.

## References
- The carousel skill: the deck, the sizes and the checks (`.claude/skills/carousel/SKILL.md`)
- The renderer: `node scripts/render-carousel.mjs <brand>/<slug> --sizes {{sizes}}` (`--validate` first)
- The deck schema: `src/components/root/carousel/schema.ts`

## Constraints
- Do not rewrite a slide's words, because copy and claims are marketing's; return a slide that overflows with the field named.
- Validate the deck before rendering, because a schema error shows only after a long render.
- Look at every slide in Arabic and English, because overlaps and cut-off text pass a file check.
- Upload nothing and attach nothing to the draft here, because a slide that leaves this machine goes to the approval queue and needs {{login}}'s yes first.

## Deliverable
- The PNGs, the PDF and the captions under `~/Downloads/carousels/<brand>/<slug>/`.
- One line per slide: ok, or the overflow and its field.
- A closing question: "Shall I upload the slides and attach them to the draft?"

Done when: the deck validates, every slide is rendered at {{sizes}} in both languages and was looked at, and the folder path and any overflow are reported.
Stops at: {{login}}'s yes before the slides are uploaded or attached to a draft.
