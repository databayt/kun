---
{
  "id": "tech.web.release",
  "label": {
    "en": "Release a block",
    "ar": "أصدر كتلة"
  },
  "icon": "Rocket",
  "when": {
    "intent": "a code-complete block on main should reach the client, verified live"
  },
  "route": "plan",
  "subs": [
    "web"
  ],
  "gate": null,
  "slots": {
    "repo": {
      "context": "repo",
      "default": "hogwarts"
    },
    "block": {
      "ask": "the block name to release"
    },
    "issue": {
      "ask": "the issue number it closes out (optional)",
      "default": "none"
    },
    "today": {
      "context": "today"
    }
  },
  "drive": 0.8,
  "weight": 1,
  "role": "next",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "release the block",
      "send the block to the client",
      "hand the block to the client",
      "take the block live",
      "finish and release the block"
    ],
    "ar": [
      "أخرج الكتلة للناس",
      "أصدر الكتلة",
      "سلّم الكتلة بعد الفحص",
      "أطلق الكتلة",
      "نفّذ إصدار الكتلة"
    ]
  },
  "next": [
    "tech.infra.watch",
    "tech.quality.signed"
  ]
}
---

## Task
Take {{block}} in {{repo}} from finished work on main to verified production, so the client sees a working page and the issue records the evidence.

## Context
- Repo: {{repo}} · block: {{block}} · issue: {{issue}}
- Today: {{today}}
- The work is already committed on main with a clean tree; this order does not write new code.

## References
- The release skill (handover, check, ship, watch, then comment and close): `.claude/skills/release/SKILL.md`
- The stages it chains: `.claude/skills/handover/SKILL.md`, `.claude/skills/check/SKILL.md`, `.claude/skills/ship/SKILL.md`, `.claude/skills/watch/SKILL.md`
- A repo with a `wrangler.jsonc` deploys through `.claude/skills/deploy/SKILL.md`

## Constraints
- Stop on a dirty tree or a branch other than main, because a release of unpushed work ships something nobody reviewed.
- Run handover and check first and report ready or blocked; the production step runs only after the owner's yes, because a deploy reaches real users and school data.
- Never touch production data outside the agreed window, because a school may be using it.

## Deliverable
- The handover and check verdicts with the first failing item, if any.
- After the yes: the production URL, a screenshot, and console and network errors from the watch step.
- A comment on the issue with the URL and verdict, with the issue left for the accept loop to close.

Done when: the live page loads without console errors and the issue carries the URL and the verdict.

Stops at: the owner's yes before the production deploy. Ready to deploy {{block}}?
