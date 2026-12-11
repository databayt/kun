---
{
  "id": "marketing.queue.refill",
  "label": {
    "en": "Refill the post queue",
    "ar": "تعبئة طابور المنشورات"
  },
  "icon": "Layers",
  "when": {
    "intent": "keep a brand's scheduled posts above three weeks by readying waiting drafts for review"
  },
  "route": "do",
  "subs": ["social"],
  "gate": null,
  "slots": {
    "brand": {
      "choice": [
        "Balqalam",
        "Mkan"
      ],
      "default_by_repo": {
        "hogwarts": "Balqalam",
        "mkan": "Mkan"
      },
      "default": "Balqalam"
    },
    "count": {
      "ask": "how many posts to ready (default: the stock gap, at least 3)"
    },
    "today": {
      "context": "today"
    }
  },
  "data": "own",
  "drive": 0.8,
  "weight": 3,
  "role": "start",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "refill the queue",
      "the queue is running out",
      "ready the next posts",
      "make more posts",
      "keep the queue alive"
    ],
    "ar": [
      "عبّئ الطابور",
      "الطابور سينفد",
      "جهّز المنشورات القادمة",
      "منشورات أكثر"
    ]
  },
  "next": ["marketing.draft.approve"]
}
---

## Task
Ready {{count}} waiting {{brand}} drafts for review: a short caption and its slides each, so a person only has to approve them.

## Context
- The stock: `GET /api/machine/social/stock?brand=<id>` (machine token). `gap` is how many posts are owed to the three-week floor, counting readied drafts not yet approved; `waitingCopyOnly` is the copy with no media. The weekly wrapper (`scripts/refill-queue.sh`) reads it and hands the session the exact draft ids; by hand, list them with `node scripts/social-drafts.mjs waiting --brand <id> --limit <n>`.
- Balqalam's supply is the editorial queue: 89 numbered drafts in `content/social/queue/balqalam/` already sit in review as `answered`, copy-only, about 670 characters each. Take them in sequence order (`requestedBy` = `queue:balqalam#NNN`), lowest first.
- Mkan's supply is its homes: `pnpm --dir ~/mkan social:queue --plan --count=<n>`, then the live run once the founder confirms broker consent covers Facebook and Instagram.
- Today: {{today}}.

## References
- The stock endpoint and the weekly wrapper: `GET /api/machine/social/stock` and `scripts/refill-queue.sh` in kun.
- The draft tool: `scripts/social-drafts.mjs` (list, revise) · the deck schema: `src/components/root/carousel/schema.ts` · the renderer: `scripts/render-carousel.mjs`.
- Follow the carousel and draft skills for the slide rules and the copy rules.

## Constraints
- Per draft, in this order, because each step feeds the next:
  1. Read the draft's long `ar`/`en`, its `brief` and the SPOTLIGHT.md its frontmatter names. Those are the only facts allowed.
  2. Write a deck `content/carousels/<brand>/qNNN-<slug>.json` (schema: `src/components/root/carousel/schema.ts`): a cover, 3–5 point or steps slides taken from the long text, and a cta slide. Latin digits. An art plate on the cover and the points (`public/carousel-art/`).
  3. Render with kun's dev server on :3000: `node scripts/render-carousel.mjs --brand <brand> --slug qNNN-<slug> --langs ar --sizes 1080x1350 --scale 1 --no-pdf`. Look at every slide. Nothing may overlap and nothing may be cut off.
  4. Upload each slide to `s3://databayt-cdn/<brand>/social/queue/qNNN-<slug>/NN.png` with a `.jpg` sibling (Instagram).
  5. Write the short caption: at most 300 characters, the hook in the first 125, no link (the WhatsApp line is appended at send time). Arabic first, English a sibling and not a translation.
  6. `node scripts/social-drafts.mjs revise <id> --ar <file> --en <file> --media "<png urls>"`. If the craft gate refuses, rewrite. After two refusals, leave that draft and take the next one.
- Review only. Never approve, schedule or publish. A person approves in the Kun app, and approving for a date fans the post out to Facebook, Instagram and (for a reel) TikTok.
- A draft whose `format` is `screen` or `video` wants a real product capture (`/shoot`, `/record`). Make the deck now, and note the capture as owed.
- No real names, faces or data of students or parents. No number, price or date that is not in the draft or its spotlight.

## Deliverable
- The list of drafts readied (id, sequence, slide count) and any that were skipped and why.
- The stock before and after.

Done when: the drafts that were readied each carry a caption and their slides, none is approved or scheduled, and the stock before and after is stated.
Stops at: the owner's approval in the Kun app.
