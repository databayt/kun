---
{
  "id": "image.lane.plan",
  "label": {
    "en": "New image pack",
    "ar": "حزمة صور جديدة"
  },
  "icon": "Image",
  "when": {
    "intent": "new image work, nothing started yet",
    "project": "any"
  },
  "route": "plan",
  "gate": null,
  "slots": {
    "lane": {
      "choice": [
        "hero",
        "og",
        "carousel",
        "mockup",
        "lifestyle",
        "screens",
        "brand-kit"
      ],
      "default": "hero"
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
      "default": "hogwarts"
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
    "ratio": {
      "choice": [
        "landscape 16:9",
        "portrait 4:5",
        "square 1:1",
        "vertical 9:16"
      ],
      "default": "landscape 16:9",
      "q": {
        "en": "Which shape?",
        "ar": "ما الشكل؟"
      },
      "choice_ar": [
        "أفقي 16:9",
        "طولي 4:5",
        "مربع 1:1",
        "عمودي 9:16"
      ]
    },
    "platform": {
      "choice": [
        "Website",
        "Facebook",
        "Instagram",
        "LinkedIn"
      ],
      "default": "Website",
      "q": {
        "en": "Where will it be posted?",
        "ar": "أين سيُنشر؟"
      },
      "choice_ar": [
        "الموقع",
        "فيسبوك",
        "إنستغرام",
        "لينكدإن"
      ]
    }
  },
  "drive": 1,
  "weight": 1,
  "role": "start",
  "board": true,
  "record": "none",
  "next": ["image.pack.make", "image.slides.render", "image.page.shoot"],
  "triggers": {
    "en": [
      "brand kit",
      "carousel",
      "hero image",
      "lifestyle image",
      "mockup",
      "og image",
      "screenshots",
      "new image",
      "image pack"
    ],
    "ar": [
      "صورة جديدة",
      "حزمة صور",
      "صورة رئيسية",
      "كاروسيل",
      "لقطات شاشة",
      "طقم الهوية",
      "صورة المشاركة",
      "مجسّم",
      "صورة حياتية"
    ]
  },
  "model": "opus",
  "effort": "high"
}
---

## Task
Plan a new {{lane}} job for {{repo}} in two turns: first ask the questions that change the work, then, once the answers come back, write the plan. Plan only; change nothing.

## Context
- Repo / brand: {{repo}} / {{brand}}
- Subject: {{subject}}
- Shape and destination: {{ratio}} · {{platform}}
- Today: {{today}}
- The request's settings were already chosen in the app and are given above. Do not ask about them again.
- The lane (this lane's recipe: the tools, model lanes, effort and gates it was built for; the plan follows it, and a step it leaves out is left out):

{{recipe}}

## References
- Brand kit (identity): https://github.com/databayt/kun/blob/main/content/media/brand-kit.json
- Real captures: look in ~/media/{{repo}}/ before generating anything.
- The image skills: `higgs` (generate), `shoot` (real stills), `carousel` (text-bearing formats); `media-qa` checks every set.

## Constraints
- Real captures first; generate only what a capture cannot show.
- Plan only: no render, no spend, no write.
- List every action that needs the person's yes, each with its exact command.
- Gather read-only first and say in one line what you read.
- Reply in English; write the plan in your reply only, not in a file.

## Deliverable
**Turn 1: questions only.** After the read-only gathering, write one line saying what you read, then end the turn with a `kun-questions` block in the format of `departments/_shared/ask.md`: at most three questions in all that change the work (what picture, for which brand and where it is posted), each option a real choice, the recommended option first with "(Recommended)" at the end of its label. No plan in this turn. Never write the questions as prose.

Lane questions: {{lane_questions}}

Lane questions come first and replace any generic question about the same choice, so the total stays at three; with none listed above, ask only what the request does not already say.

**Turn 2, after the answers:** if an answer opens a new question that changes the work, ask it the same way. Otherwise write a short plan:
- The brief in one line: what, for whom, where it lands.
- Steps as a numbered list: step → tool → model lane → gate (tools and lanes from the recipe above).
- The actions that need the person's yes, each with its exact command.
- The first step and what it produces, ending with the question "Shall I start with ...?". Then stop.

Done when: the questions were asked in a `kun-questions` block, then a short plan was written in the reply with the brief in one line, the steps with their tools, and the actions that wait for a yes, ending with "Shall I start with ...?".
Stops at: the person's yes on the first step.
