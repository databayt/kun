---
{
  "id": "image.pack.make",
  "label": {
    "en": "Make the pictures",
    "ar": "اصنع الصور"
  },
  "icon": "Sparkles",
  "when": {
    "intent": "make the generated pictures of an approved brief with the generators that are open today"
  },
  "route": "do",
  "subs": [
    "graphics"
  ],
  "gate": null,
  "slots": {
    "brief": {
      "ask": "the approved brief: the plan's link, or what the pictures show, for whom and where"
    },
    "repo": {
      "context": "repo",
      "default": "hogwarts"
    },
    "brand": {
      "choice": [
        "Balqalam",
        "Databayt"
      ],
      "default_by_repo": {
        "hogwarts": "Balqalam",
        "kun": "Databayt"
      },
      "default": "Balqalam"
    },
    "login": {
      "context": "login"
    },
    "today": {
      "context": "today"
    }
  },
  "drive": 0.6,
  "weight": 2,
  "role": "next",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "make the pictures",
      "run the pack",
      "generate the pack",
      "make the pictures of the brief",
      "render the approved pack"
    ],
    "ar": [
      "اصنع الصور",
      "شغّل حزمة الصور",
      "نفّذ حزمة الصور",
      "اصنع صور الحزمة"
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
Make the generated pictures of the approved brief {{brief}} for {{brand}}, so a finished pack reaches media-qa and {{login}} with every picture on brand and marked as generated.

## Context
- Repo: {{repo}} · brand: {{brand}} · today: {{today}}
- Open today, in the order the higgs skill gives: the library first (`node scripts/higgs-library.mjs lookup`), then the Gemini app seat, run as a pack: `node scripts/gemini-web.mjs <pack-dir>` or, for a whole pack, `node scripts/media-run.mjs <pack-dir>`. It costs nothing on the plan but has a cap of pictures per window.
- Closed today, never used: Higgsfield (no credits), Google direct (paid, off), Antigravity (account check). A pack is a folder with numbered references, `prompt.txt` and `pack.json`.

## References
- The generator ladder, pack mode and known failures: the higgs skill (`.claude/skills/higgs/SKILL.md`)
- The pack contract: `scripts/lib/media-pack.mjs`
- Brand kit: https://github.com/databayt/kun/blob/main/content/media/brand-kit.json
- Real captures to use as references: `~/media/{{repo}}/`

## Constraints
- Start the run only after {{login}} says yes to it, because the seat's cap is shared with other work and one run uses the window.
- On a cap the runner exits with code 2: report the reset time it prints and stop, because looping on a capped seat wastes the window.
- A real screen of the product is never generated, because a made-up screen claims a feature the product may not have; ask `image.page.shoot` for it.
- No text inside a generated picture, because generated lettering breaks and Arabic breaks twice; copy goes on in the carousel renderer.
- Read every result next to its references (no people, plates or lettering), and fix in the same chat at most twice, because a third try rarely beats the second.
- One file per picture, overwrite the old one, and mark each as illustrative; no real face or data of a student or parent.

## Deliverable
- The pack folder with `pack.json`, the pictures under `~/media/{{repo}}/` and the run's `report.json`.
- A list of each picture with its job, the fixes used and anything still off.
- A closing question: "Shall I run media-qa over the pack?"

Done when: every job of the pack has a saved file that was read next to its references and is marked illustrative, and the list is ready for `image.pack.review`.
Stops at: {{login}}'s yes before the run starts, and the owner's approval after media-qa.
