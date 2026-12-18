---
{
  "id": "image.homes.make",
  "label": {
    "en": "Home photos",
    "ar": "صور المنازل"
  },
  "icon": "House",
  "when": {
    "intent": "make listing photos, a title and a description from the TikTok video of mkan homes"
  },
  "route": "do",
  "subs": [
    "graphics"
  ],
  "gate": null,
  "slots": {
    "homes": {
      "ask": "one home's code such as K7510, or how many of the next homes",
      "default": "the next 3 homes",
      "q": {
        "en": "Which homes?",
        "ar": "أي المنازل؟"
      }
    },
    "login": {
      "context": "login"
    },
    "today": {
      "context": "today"
    }
  },
  "drive": 1,
  "weight": 1,
  "role": "start",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "home photos",
      "photos of the homes",
      "make the home photos",
      "listing photos from the video",
      "tiktok video to photos",
      "airbnb photos"
    ],
    "ar": [
      "صور المنازل",
      "اصنع صور المنازل",
      "صور المنزل من الفيديو",
      "صور من فيديو تيك توك"
    ]
  },
  "next": [
    "image.homes.review",
    "image.homes.undo"
  ],
  "model": "sonnet",
  "effort": "low"
}
---

## Task
Make the listing photos, title and description of {{homes}} from their own TikTok video and put them in the CRM and on the mkan website, so a tenant sees the home the way Airbnb would show it.

## Context
- Repo: mkan (`~/mkan`) · asked by {{login}} · today: {{today}}
- The sweep already does this for new homes at 06:00 and 15:00. This run is for a home someone wants now, or for homes that still wait.
- One home takes a few minutes on this Mac and costs nothing but a fraction of a cent of the capped Claude credits.

## References
- The line and its checks: `scripts/crm/tiktok-photos.ts` in mkan, and https://github.com/databayt/mkan/issues/170
- The owner's decision that this lane publishes without a person: `.claude/memory/decisions/2026-12-18-home-photos-publish-without-approval.md`

## Constraints
- Run only the command below. Never edit, generate or upload a picture any other way, because the checks live in the command.
- One home: `pnpm -s tt:photos --id=<code> --apply`. The next N homes: `pnpm -s tt:photos --limit=<N> --apply`, at most 10 in one run.
- "another run is making photos now" means the sweep holds the line: say so and stop, because two runs would overload the Mac.
- A home that comes back `thin`, `taken` or `no-video` is left as it was on purpose. Report the reason, do not force it.
- No phone number, broker name or handle in the answer.

## Deliverable
- One line per home: its code, how many photos, the new title, and the page link `https://www.mkan.rw/en/k/<code>`.
- The homes left alone, each with its reason.
- The board picture of each home made (its path is printed under the home).

Done when: the command ended, every home asked for is listed with its link or its reason, and one page was opened to see its photos.
Stops at: nothing. The owner approved automatic publishing for this lane; `image.homes.undo` puts a home back.
