---
{
  "id": "rnd.textbook.adjudicate",
  "label": {
    "en": "Adjudicate a twin",
    "ar": "افصل في صفحات الكتاب"
  },
  "icon": "Scale",
  "when": {
    "intent": "settle the pages where two reads of a textbook disagree"
  },
  "route": "do",
  "subs": [
    "curriculum"
  ],
  "gate": null,
  "slots": {
    "book": {
      "ask": "the book id, for example sd-g12-biology"
    },
    "mode": {
      "choice": [
        "repair",
        "verify"
      ],
      "default": "repair"
    },
    "login": {
      "context": "login"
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
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "adjudicate the queued pages",
      "settle the page disagreements",
      "repair the twin pages",
      "re-verify the book twin",
      "benchmark the transcription"
    ],
    "ar": [
      "حسم خلافات الصفحات",
      "أصلح صفحات الكتاب المعلقة",
      "أعد التحقق من الكتاب",
      "افصل في الصفحات المتنازع عليها"
    ]
  },
  "next": [
    "rnd.textbook.status"
  ],
  "effort": "medium"
}
---

## Task
Run the {{mode}} mode of the textbook workflow on {{book}} so every page where two blind reads disagree is settled against the scan, and the twin's agreement score is written.

## Context
- Today: {{today}} · repo {{repo}} · asked by {{login}}
- `repair` adjudicates the saved queue only; `verify` re-reads a sample and queues what disagrees. Transcribing a whole new book is `rnd.curriculum.convert`.

## References
- The textbook skill and its workflow: `.claude/skills/textbook/SKILL.md` (`.claude/workflows/textbook.js`)
- The adjudicate agent, which settles a page against its image and never invents: `.claude/agents/adjudicate.md`
- The markdown standard: `.claude/skills/md/SKILL.md`
- The scores the run writes: `.claude/memory/textbook-scores.json`

## Constraints
- Settle each page against the scan; never correct a printed word or guess an illegible one, because the twin must say what the book says.
- Touch a book's pages-md only through the workflow, never by hand, because a hand edit is not covered by any agreement score.
- A failed preflight canary aborts the run; report it, do not work around it.
- Landing the twin on the CDN waits for the catalog's twin gate; this formula does not land, because a twin below the threshold must not replace what schools read.

## Deliverable
- Pages queued, pages repaired, pages left and why.
- The agreement score of the run and the grade it gives.
- The next step: land it, run another round, or hold.

Done when: the saved queue of {{book}} is empty or each remaining page is listed with its reason, and the run's agreement score is stored.

Stops at: the catalog's twin gate; nothing lands before it passes.
