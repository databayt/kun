---
{
  "id": "image.homes.undo",
  "label": {
    "en": "Undo home photos",
    "ar": "تراجع عن صور منزل"
  },
  "icon": "Undo2",
  "when": {
    "intent": "put one mkan home back to its old photos and text"
  },
  "route": "do",
  "subs": [
    "graphics"
  ],
  "gate": null,
  "slots": {
    "home": {
      "ask": "the home's code, such as K7510",
      "q": {
        "en": "Which home?",
        "ar": "أي منزل؟"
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
  "role": "next",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "undo home photos",
      "undo the photos of",
      "put the old photos back",
      "remove the new photos"
    ],
    "ar": [
      "تراجع عن صور المنزل",
      "أعد الصور القديمة",
      "احذف الصور الجديدة"
    ]
  },
  "next": [
    "image.homes.review"
  ],
  "model": "sonnet",
  "effort": "low"
}
---

## Task
Put {{home}} back to the photos, title and description it had before the home photos line changed it.

## Context
- Repo: mkan (`~/mkan`) · asked by {{login}} · today: {{today}}
- The old values are kept in the mkan database. The command restores the CRM first, then the website.

## References
- The line: https://github.com/databayt/mkan/issues/170

## Constraints
- Show what will change first: `pnpm -s tt:photos --remove=<code>`. Then run it with `--apply`.
- One home at a time, and only the home that was named, because this changes a public page.
- The home may leave the website again if its old photos show a broker's number. Say so when it does.

## Deliverable
- What was restored (photos and text) and the page link `https://www.mkan.rw/en/k/<code>`.

Done when: the command confirmed the home and its page shows the old photos or the video again.
