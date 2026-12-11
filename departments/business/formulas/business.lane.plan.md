---
{
  "id": "business.lane.plan",
  "label": {
    "en": "New desk job",
    "ar": "مهمة مكتب جديدة"
  },
  "icon": "Briefcase",
  "when": {
    "intent": "new business work, nothing started yet",
    "project": "any"
  },
  "route": "plan",
  "gate": null,
  "slots": {
    "lane": {
      "choice": [
        "week",
        "decision",
        "price",
        "premortem"
      ],
      "default": "week"
    },
    "recipe": {
      "lane": "recipe",
      "of": "lane",
      "default": "No lane recipe for this lane yet: use the generic plan below."
    },
    "lane_questions": {
      "lane": "questions",
      "of": "lane",
      "default": "none"
    },
    "repo": {
      "context": "repo",
      "default": "kun"
    },
    "subject": {
      "ask": "what it is about, in a few words (optional)",
      "default": "none",
      "q": {
        "en": "What is it about?",
        "ar": "عن ماذا؟"
      }
    },
    "today": {
      "context": "today"
    },
    "why": {
      "context": "company.why",
      "default": "cash flow first: work earns its place only if it moves a school toward paying"
    }
  },
  "drive": 1,
  "weight": 1,
  "role": "start",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "log a decision",
      "premortem",
      "price a school",
      "weekly plan",
      "plan the week",
      "record a decision",
      "price for a school",
      "pre-mortem"
    ],
    "ar": [
      "خطة الأسبوع",
      "سجّل قراراً",
      "سعّر مدرسة",
      "ما قبل الفشل",
      "مهمة مكتب"
    ]
  },
  "model": "opus",
  "effort": "high",
  "next": [
    "business.decision.record",
    "business.sprint.plan"
  ]
}
---

## Task
Plan a new {{lane}} job for {{repo}} in two turns: first ask the questions that change the work, then, once the answers come back, write the plan. Plan only; change nothing.

## Context
- Repo: {{repo}}
- Subject: {{subject}}
- The drive: {{why}}
- Today: {{today}}
- The request's settings were already chosen in the app and are given above. Do not ask about them again.
- The lane (this lane's recipe: the tools, model lanes, effort and gates it was built for; the plan follows it, and a step it leaves out is left out):

{{recipe}}

## References
- The CEO canon: `docs/CANON.md` (ten books, one operating move).
- The north star metric: `docs/NORTH-STAR.md` (active paying schools).
- The approved price: content/media/markets.json (terms in hogwarts pricing/rates.ts).

## Constraints
- Plan only: write nothing to the journal or the CRM yet.
- Name the paying-school number the work moves; if it moves none, say so.
- List every action that needs the person's yes, each with its exact command.
- Gather read-only first and say in one line what you read.
- Reply in English; write the plan in your reply only, not in a file.

## Deliverable
**Turn 1: questions only.** After the read-only gathering, write one line saying what you read, then end the turn with a `kun-questions` block in the format of `departments/_shared/ask.md`: at most three questions in all that change the work (what the decision or plan is and what it must move), each option a real choice, the recommended option first with "(Recommended)" at the end of its label. No plan in this turn. Never write the questions as prose.

Lane questions: {{lane_questions}}

Lane questions come first and replace any generic question about the same choice, so the total stays at three; with none listed above, ask only what the request does not already say.

**Turn 2, after the answers:** if an answer opens a new question that changes the work, ask it the same way. Otherwise write a short plan:
- The brief in one line: what, for whom, where it lands.
- Steps as a numbered list: step → tool → model lane → gate (tools and lanes from the recipe above).
- The actions that need the person's yes, each with its exact command.
- The first step and what it produces, ending with the question "Shall I start with ...?". Then stop.

Done when: the questions block is asked, and after the answers the plan ends with the first step and the question "Shall I start with ...?".
