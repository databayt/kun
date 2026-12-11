---
{
  "id": "support.intake.classify",
  "label": {
    "en": "Classify an intake case",
    "ar": "صنّف حالة واردة"
  },
  "icon": "Split",
  "when": {
    "intent": "decide whether a support case needs a guide or a code change"
  },
  "route": "do",
  "gate": null,
  "slots": {
    "case_id": {
      "ask": "the case id from the support ledger (no names or numbers)"
    },
    "door": {
      "choice": [
        "report",
        "chatbot",
        "whatsapp"
      ],
      "default": "report"
    },
    "text": {
      "ask": "the case text, as the person wrote it (quote it, never paraphrase names or numbers)"
    },
    "reading": {
      "ask": "what the voice notes, video and screenshots of the case say, or none"
    },
    "guides": {
      "ask": "the public help guides, one line each: slug and title"
    },
    "today": {
      "context": "today"
    }
  },
  "data": "private",
  "drive": 0.8,
  "weight": 2,
  "role": "next",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "classify the case",
      "classify the intake case",
      "guide or change",
      "does this case need a code change",
      "sort the intake"
    ],
    "ar": [
      "صنّف الحالة",
      "صنف الحالة",
      "دليل أو تعديل",
      "هل تحتاج الحالة تعديل في الكود",
      "فرز الحالات الواردة"
    ]
  },
  "next": ["support.case.reply", "support.report.decide"]
}
---

## Task
Read case {{case_id}} (arrived through the {{door}} door) and decide what it needs: a guide (an answer from the public help or the knowledge base), a change (a code fix in the hogwarts repo), or both. Then write the work order for it.

## Context
- The case text, in the person's own words: {{text}}
- What the attached voice notes, video and screenshots say: {{reading}}
- The public help guides (slug, title): {{guides}}
- Today: {{today}}

## References
- The support-index guides above, and the LIVE knowledge-base entries (scripts/support/kb.mjs list): a case they already answer is a guide.
- The hogwarts repo at ~/hogwarts for code paths: read it to find where a bug would live; never change it here.
- The school-support skill: the tiers (0 the bot answers, 1 a drafted reply, 2 a diagnosis on production, 3 a code fix).

## Constraints
- Write English only. Keep any quoted user text in its original language, inside quotes.
- No names, phone numbers, emails or PINs anywhere in the answer: describe the person by role only.
- Never invent a feature: if the guides and the code do not show it exists, say so and choose change.
- Choose guide only when a guide or a KB entry really answers the case; choose change when the product is wrong or missing something; both when the person needs an answer now and the product also needs fixing.
- Read only. Do not edit files, post to GitHub or touch production.

## Deliverable
Exactly one JSON object and nothing else:
{"kind":"guide|change|both","topic":"<one of the existing topics: login, live-class, mic-camera, app, accounts, timetable, attendance-grades, fees, other>","tier":0-3,"guideSlug":"<slug or null>","confidence":0-1,"reason":"<one line>","formula":{"task":"","context":"","references":[""],"constraints":[""],"deliverable":"","acceptance":[""]}}
The formula is the work order for the next agent: a task, its context (scrubbed wording), references (guide slugs, code paths), constraints, a deliverable, and acceptance checks that can be proven.

Done when: the answer is one JSON object that parses and carries kind, topic, tier, guideSlug, confidence, reason and the work-order formula.
