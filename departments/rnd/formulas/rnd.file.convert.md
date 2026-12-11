---
{
  "id": "rnd.file.convert",
  "label": {
    "en": "Convert to Markdown",
    "ar": "حوّل إلى ماركداون"
  },
  "icon": "FileText",
  "when": {
    "intent": "a file or a link should become clean Markdown"
  },
  "route": "do",
  "subs": [
    "curriculum"
  ],
  "gate": null,
  "slots": {
    "source": {
      "ask": "the file path or the link to convert"
    },
    "login": {
      "context": "login"
    },
    "repo": {
      "context": "repo",
      "default": "kun"
    },
    "today": {
      "context": "today"
    }
  },
  "drive": 0.4,
  "weight": 1,
  "role": "next",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "convert this file to markdown",
      "turn this link into markdown",
      "make clean markdown from this",
      "read this document as markdown"
    ],
    "ar": [
      "حوّل هذا الملف إلى ماركداون",
      "حوّل الرابط إلى ماركداون",
      "اجعل المستند ماركداون",
      "اقرأ هذا الملف كماركداون"
    ]
  },
  "next": [
    "rnd.market.scan"
  ],
  "effort": "low"
}
---

## Task
Convert {{source}} to clean Markdown the team can read, search and reuse, and say where it landed.

## Context
- Today: {{today}} · repo {{repo}} · asked by {{login}}
- This is for one file or page, such as a regulator PDF, an Office deck or a web page. A school textbook is not converted here: it goes to `rnd.curriculum.convert`, which verifies every page.

## References
- The convert skill and its MarkItDown tool: `.claude/skills/convert/SKILL.md`
- The house Markdown standard, to judge the result: `.claude/skills/md/SKILL.md`

## Constraints
- Convert what is printed and keep tables as tables; never summarise or correct the source, because the Markdown stands in for it.
- Convert only material the person owns or that is public, because the result may be stored in a repo that is public.
- Write the output only where the person asked, or show it in the reply.

## Deliverable
- The Markdown, or the path it was written to, with its length and anything that did not convert.
- One line on its quality: headings, tables and language direction intact or not.

Done when: the Markdown exists at the stated place or in the reply, and every part that failed to convert is named.
