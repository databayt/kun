---
{
  "id": "rnd.curriculum.convert",
  "label": {
    "en": "Convert the textbooks",
    "ar": "حوّل الكتب المدرسية"
  },
  "icon": "BookOpen",
  "when": {
    "intent": "curriculum textbooks need Markdown twins"
  },
  "route": "plan",
  "subs": [
    "curriculum"
  ],
  "gate": null,
  "slots": {
    "book": {
      "ask": "the book id or grade to convert, for example sd-g12-biology"
    },
    "repo": {
      "context": "repo",
      "default": "catalog"
    },
    "today": {
      "context": "today"
    }
  },
  "drive": 0.5,
  "weight": 1,
  "role": "next",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "convert the textbooks",
      "textbook markdown",
      "pdf to markdown for the grade",
      "verify the twin",
      "textbook twin"
    ],
    "ar": [
      "حوّل الكتب",
      "نسخة ماركداون للكتاب",
      "تحويل كتب الصف",
      "تحقق من النسخة"
    ]
  },
  "next": [
    "rnd.textbook.status",
    "rnd.textbook.adjudicate"
  ]
}
---

## Task
Convert {{book}} in {{repo}} to a verified Markdown twin.

## Context
- Book: {{book}}
- Repo: {{repo}}
- Today: {{today}}

## References
- The textbook skill: `~/.claude/skills/textbook/SKILL.md`
- The md standard: `~/.claude/skills/md/SKILL.md`
- The transcribe and adjudicate agents

## Constraints
- Transcribe exactly as printed; never correct or guess a word.
- A page that two reads disagree on goes to adjudication against the scan.
- Landing a twin in the catalog repo waits for the agreement score to pass.

## Deliverable
- The twin with its agreement score and the pages that needed adjudication.
- The twin landed in the catalog repo with Refs #N.

Done when: the twin of {{book}} exists with its agreement score, every disputed page is adjudicated, and it is landed in the catalog repo with Refs #N, or the reply says which gate held it back.
