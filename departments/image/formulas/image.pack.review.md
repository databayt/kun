---
{
  "id": "image.pack.review",
  "label": {
    "en": "Review an image set",
    "ar": "راجع مجموعة صور"
  },
  "icon": "ScanEye",
  "when": {
    "intent": "a finished set of images needs a QA pass"
  },
  "route": "plan",
  "gate": null,
  "slots": {
    "repo": {
      "context": "repo",
      "default": "hogwarts"
    },
    "today": {
      "context": "today"
    },
    "set": {
      "ask": "the folder or link of the images to review"
    }
  },
  "drive": 0.8,
  "weight": 1,
  "role": "next",
  "board": true,
  "record": "none",
  "next": ["image.page.shoot", "image.pack.make"],
  "triggers": {
    "en": [
      "review the images",
      "qa the images",
      "check the images",
      "review the pack"
    ],
    "ar": [
      "راجع الصور",
      "فحص الصور",
      "راجع المجموعة"
    ]
  }
}
---

## Task
Run media-qa over {{set}} and report pass or the exact fixes.

## Context
- Repo: {{repo}}
- Today: {{today}}
- Input: {{set}}

## References
- The set: {{set}}
- Brand kit: https://github.com/databayt/kun/blob/main/content/media/brand-kit.json

## Constraints
- Read-only: do not edit pixels; report findings.
- Check Arabic shaping, RTL, brand, PII and safe areas.

## Deliverable
A pass or a numbered fix list, one line per file, and the verdict: ready or blocked.

Done when: media-qa has run over the set and the reply gives a pass or a numbered fix list, one line per file, with the verdict ready or blocked.
