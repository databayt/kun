---
{
  "id": "tech.quality.run",
  "label": {
    "en": "Run the quality pass",
    "ar": "شغّل فحص الجودة"
  },
  "icon": "ShieldCheck",
  "when": {
    "intent": "a block or a URL needs a quality pass before it ships"
  },
  "route": "plan",
  "subs": [
    "quality"
  ],
  "gate": null,
  "slots": {
    "repo": {
      "context": "repo",
      "default": "hogwarts"
    },
    "block": {
      "ask": "the block name (or a URL starting with /) to check"
    },
    "today": {
      "context": "today"
    }
  },
  "drive": 0.6,
  "weight": 1,
  "role": "next",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "quality pass",
      "qa the block",
      "run the quality check",
      "is it ready to ship",
      "pre-demo check"
    ],
    "ar": [
      "فحص الجودة",
      "اختبر الكتلة",
      "هل هو جاهز للشحن",
      "فحص قبل العرض"
    ]
  }
}
---

## Task
Run the quality pass on {{block}} in {{repo}}: qa, check, tests and the security scan, then say ready or blocked.

## Context
- Repo: {{repo}}
- Block or URL: {{block}}
- Today: {{today}}

## References
- The qa skill: `~/.claude/skills/qa/SKILL.md`
- The check skill: `~/.claude/skills/check/SKILL.md`
- The handover skill: `~/.claude/skills/handover/SKILL.md`
- The security skill: `~/.claude/skills/security/SKILL.md`

## Constraints
- Detect and verify before fixing; fix only the safe tiers on your own.
- Anything left over goes into one signoff issue for a person; the pass never approves its own result.
- Never touch production data.

## Deliverable
- A verdict: ready or blocked, with the evidence for each check.
- Fixes committed with Refs #N, and one signoff issue for the rest.
