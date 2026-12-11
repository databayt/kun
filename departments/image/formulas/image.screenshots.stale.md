---
{
  "id": "image.screenshots.stale",
  "label": {
    "en": "Stale stills",
    "ar": "صور قديمة للصفحات"
  },
  "icon": "History",
  "when": {
    "intent": "list the pages and flows whose screenshot is older than the code behind it"
  },
  "route": "plan",
  "subs": [
    "screenshots"
  ],
  "gate": null,
  "slots": {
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
  "drive": 0.5,
  "weight": 1,
  "role": "next",
  "board": false,
  "record": "none",
  "due": {
    "weekdays": [
      0
    ]
  },
  "triggers": {
    "en": [
      "stale stills",
      "stills out of date",
      "which pages need new stills",
      "outdated page stills",
      "pages with an old still"
    ],
    "ar": [
      "الصور القديمة للصفحات",
      "شاشات قديمة تحتاج إعادة",
      "أي الصفحات تغيّرت بعد تصويرها",
      "مراجعة لقطات الصفحات"
    ]
  },
  "next": [
    "image.page.shoot"
  ],
  "model": "sonnet",
  "effort": "low"
}
---

## Task
List the pages and flows of {{repo}} whose screenshot is older than the code behind it, so the screenshots sub's two numbers are read and the re-shoot goes to the ones people will see.

## Context
- Today: {{today}} · read for {{login}}
- A still is stale when its source (the flow's `paths`, else its block) has commits after the sha filed with it. `record.sh` reads `~/media/manifest.json`; it reports stills and recordings together, so keep the stills here and send recordings to `video.capture.stale`.
- Pages with a current screenshot = the fresh page and flow stills. An entry with no sha is unknown: say UNMEASURED for it.
- Pushed is not deployed: a still shows the product at the stamped commit.

## References
- The report: `bash ~/.claude/scripts/record.sh stale {{repo}}` (`-v` lists the files)
- The shoot skill and its stale lane: `.claude/skills/shoot/SKILL.md`
- The order that re-shoots one: `image.page.shoot`

## Constraints
- Read only: no `--prune` and no shoot, because pruning deletes manifest entries and a shoot changes files other pages use.
- Count a dead entry (its file is gone) apart from a stale one, because it needs pruning, not a re-shoot.

## Deliverable
- The counts: stale, fresh, unknown (UNMEASURED) and dead entries.
- One line per stale page or flow with the commits since its still.
- The re-shoot line to run next.

Done when: the report states the stale, fresh and unknown counts for {{repo}}, lists each stale page or flow, and names the formula to run next.
