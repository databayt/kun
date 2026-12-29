---
{
  "id": "video.film.plan",
  "label": {
    "en": "Intro film",
    "ar": "فيلم تعريفي"
  },
  "icon": "Film",
  "when": {
    "intent": "a new film, nothing started yet for this category",
    "project": "any"
  },
  "route": "plan",
  "gate": null,
  "slots": {
    "film_label": {
      "map": {
        "introduction": "introduction film",
        "spotlight": "spotlight video",
        "course": "course video",
        "academy": "academy video",
        "whats-new": "what's new video",
        "feature": "spotlight video",
        "tutorial": "tutorial video",
        "support": "tech support video",
        "pitch": "pitch video",
        "promo": "promo video",
        "testimonial": "testimonial video",
        "announcement": "announcement video",
        "listing": "listing video",
        "product": "product film",
        "case-study": "case study video",
        "music": "music reel"
      },
      "of": "film_type"
    },
    "brand": {
      "choice": [
        "Balqalam",
        "Hogwarts",
        "Mkan",
        "Databayt",
        "Sajiyah"
      ],
      "default_by_repo": {
        "hogwarts": "Balqalam",
        "mkan": "Mkan",
        "kun": "Databayt",
        "sajiyah": "Sajiyah"
      },
      "default": "Balqalam"
    },
    "brand_ar": {
      "map": {
        "Balqalam": "بالقلم",
        "Hogwarts": "هوغورتس",
        "Mkan": "مكان",
        "Databayt": "داتابايت",
        "Sajiyah": "سجيّة"
      },
      "of": "brand"
    },
    "repo": {
      "context": "repo",
      "default": "hogwarts"
    },
    "audience": {
      "choice": [
        "school owners and principals",
        "teachers",
        "parents",
        "parents of children aged 2 to 7"
      ],
      "default_by_repo": {
        "sajiyah": "parents of children aged 2 to 7"
      },
      "default": "school owners and principals",
      "q": {
        "en": "Who is it for?",
        "ar": "لمن هذا الفيلم؟"
      },
      "choice_ar": [
        "ملاك المدارس ومديروها",
        "المعلمون",
        "أولياء الأمور",
        "آباء وأمهات أطفال من سنتين إلى سبع"
      ]
    },
    "goal": {
      "choice": [
        "the viewer books the free first month",
        "the viewer asks for a demo",
        "the viewer understands one feature",
        "a family feels at home and opens the site"
      ],
      "default_by_repo": {
        "sajiyah": "a family feels at home and opens the site"
      },
      "default": "the viewer books the free first month",
      "q": {
        "en": "What should the viewer do after watching?",
        "ar": "ماذا نريد من المشاهد بعد المشاهدة؟"
      },
      "choice_ar": [
        "يحجز الشهر الأول المجاني",
        "يطلب عرضًا تجريبيًا",
        "يفهم ميزة واحدة",
        "تشعر الأسرة أنه منها وتفتح الموقع"
      ]
    },
    "market_name": {
      "json": "content/media/markets.json",
      "path": "{{market}}.name.en"
    },
    "language": {
      "map": {
        "ar": "Arabic",
        "en": "English"
      },
      "of": "lang"
    },
    "dialect": {
      "json": "content/media/markets.json",
      "path": "{{market}}.voice.{{lang}}.dialect"
    },
    "price_line": {
      "value": "{{price}} {{currency}} per student per year",
      "value_by_repo": {
        "sajiyah": "none, this film names no price"
      }
    },
    "price": {
      "json": "content/media/markets.json",
      "path": "{{market}}.price"
    },
    "currency": {
      "json": "content/media/markets.json",
      "path": "{{market}}.currency"
    },
    "platform": {
      "choice": [
        "Facebook",
        "Instagram",
        "WhatsApp",
        "YouTube"
      ],
      "default": "Facebook",
      "q": {
        "en": "Where will it be posted?",
        "ar": "أين سيُنشر؟"
      },
      "choice_ar": [
        "فيسبوك",
        "إنستغرام",
        "واتساب",
        "يوتيوب"
      ]
    },
    "settings": { "value": "as in the film request" },
    "format": {
      "choice": [
        "vertical 9:16, mobile",
        "square 1:1, mobile",
        "horizontal 16:9, desktop"
      ],
      "default": "vertical 9:16, mobile",
      "q": {
        "en": "Which screen shape?",
        "ar": "ما شكل الشاشة؟"
      },
      "choice_ar": [
        "عمودي 9:16 للجوال",
        "مربع 1:1 للجوال",
        "أفقي 16:9 للحاسوب"
      ]
    },
    "length": {
      "choice": [
        "about 2:00",
        "about 1:00",
        "about 0:30"
      ],
      "default": "about 2:00",
      "q": {
        "en": "How long should it be?",
        "ar": "ما مدة الفيلم؟"
      },
      "choice_ar": [
        "نحو دقيقتين",
        "نحو دقيقة",
        "نحو نصف دقيقة"
      ]
    },
    "today": {
      "context": "today"
    },
    "line": {
      "choice": [
        "hogwarts",
        "mkan",
        "databayt",
        "sajiyah"
      ],
      "default_by_repo": {
        "hogwarts": "hogwarts",
        "mkan": "mkan",
        "kun": "databayt",
        "sajiyah": "sajiyah"
      },
      "default": "hogwarts"
    },
    "brand_kit_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/media/brand-kit.json"
    },
    "markets_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/media/markets.json"
    },
    "film_type": {
      "choice": [
        "introduction",
        "feature",
        "tutorial",
        "support",
        "pitch",
        "promo",
        "testimonial",
        "announcement",
        "listing",
        "product",
        "case-study",
        "music"
      ],
      "default": "introduction"
    },
    "recipe": {
      "lane": "recipe",
      "of": "film_type",
      "default": "No lane recipe for this film type yet: use the generic journey below."
    },
    "lane_questions": {
      "lane": "questions",
      "of": "film_type",
      "default": "none"
    },
    "market": {
      "choice": [
        "sd",
        "sa",
        "ae",
        "eg",
        "rw"
      ],
      "default": "sd",
      "q": {
        "en": "Which market?",
        "ar": "لأي سوق؟"
      }
    },
    "lang": {
      "choice": [
        "ar",
        "en"
      ],
      "default": "ar"
    },
    "cut": {
      "options": [
        {
          "value": "film-2min-facebook",
          "label": {
            "en": "2-minute film · Facebook · 9:16",
            "ar": "فيلم دقيقتين · فيسبوك · 9:16"
          },
          "sets": {
            "platform": "Facebook",
            "format": "vertical 9:16, mobile",
            "length": "about 2:00"
          }
        },
        {
          "value": "reel-1min-instagram",
          "label": {
            "en": "1-minute reel · Instagram/Facebook · 9:16",
            "ar": "مقطع دقيقة · إنستغرام/فيسبوك · 9:16"
          },
          "sets": {
            "platform": "Instagram",
            "format": "vertical 9:16, mobile",
            "length": "about 1:00"
          }
        },
        {
          "value": "ad-30s-facebook",
          "label": {
            "en": "30-second ad · Facebook · 9:16",
            "ar": "إعلان نصف دقيقة · فيسبوك · 9:16"
          },
          "sets": {
            "platform": "Facebook",
            "format": "vertical 9:16, mobile",
            "length": "about 0:30"
          }
        },
        {
          "value": "film-2min-youtube",
          "label": {
            "en": "2-minute film · YouTube · 16:9",
            "ar": "فيلم دقيقتين · يوتيوب · 16:9"
          },
          "sets": {
            "platform": "YouTube",
            "format": "horizontal 16:9, desktop",
            "length": "about 2:00"
          }
        }
      ],
      "q": {
        "en": "What kind of cut?",
        "ar": "ما نوع النسخة؟"
      }
    },
    "source": {
      "ask": "the path of the source video, e.g. ~/Downloads/balqalam-promo-v2.mp4 (optional)",
      "default": "none",
      "q": {
        "en": "Which source video?",
        "ar": "أي فيديو مصدر؟"
      }
    },
    "identity": {
      "map": {
        "Balqalam": "balqalam",
        "Hogwarts": "hogwarts",
        "Mkan": "mkan",
        "Databayt": "databayt",
        "Sajiyah": "sajiyah"
      },
      "of": "brand"
    },
    "projects": {
      "exec": "projects",
      "with": {
        "line": "{{line}}"
      },
      "default": "none open"
    },
    "why": {
      "context": "company.why",
      "default": "cash flow first: a film earns its place only if it moves a school toward paying"
    }
  },
  "drive": 1,
  "weight": 1,
  "role": "start",
  "board": true,
  "record": "film",
  "redirects": {
    "to": "video.stage.{stage}",
    "if": "open_project_same_type"
  },
  "triggers": {
    "en": [
      "intro film",
      "new film",
      "new video",
      "make a video",
      "promo video",
      "promo film",
      "tutorial video",
      "feature film",
      "explainer video",
      "plan a film",
      "plan a video",
      "introduction film",
      "tech support video",
      "support video",
      "pitch video",
      "testimonial video",
      "announcement video",
      "listing video",
      "product film",
      "case study video",
      "spotlight video",
      "course video",
      "academy video",
      "what's new video",
      "story video",
      "tip video",
      "neighbourhood video",
      "how-to video",
      "release video",
      "behind the scenes video",
      "build in public video",
      "music reel"
    ],
    "ar": [
      "فيديو تعريفي",
      "فيلم تعريفي",
      "فيديو جديد",
      "فيلم جديد",
      "فيديو ترويجي",
      "فيلم ترويجي",
      "فيديو تعليمي",
      "فيلم روائي",
      "انتاج فيديو",
      "فيديو شرح",
      "خطط فيديو",
      "فيلم عن ميزة",
      "فيديو دعم فني",
      "فيديو عرض",
      "فيديو شهادة عميل",
      "فيديو إعلان",
      "فيديو عقار",
      "فيلم منتج",
      "فيديو قصة نجاح",
      "فيديو ميزة",
      "فيديو درس",
      "فيديو تدريب",
      "فيديو ما الجديد",
      "فيديو دعم",
      "فيديو قصة",
      "فيديو نصيحة",
      "فيديو حي",
      "فيديو كيف",
      "فيديو إصدار",
      "فيديو خلف الكواليس",
      "فيديو البناء العلني",
      "ريل موسيقي"
    ]
  },
  "order": [
    "audience",
    "market",
    "cut"
  ],
  "model": "opus",
  "effort": "high",
  "intro": {
    "en": "An intro film for {{brand}}, made from real app screens. Three quick questions to shape it.",
    "ar": "فيلم تعريفي ل{{brand_ar}} من شاشات حقيقية للتطبيق. ثلاثة أسئلة سريعة لنضبطه."
  },
  "next": [
    "video.stage.request",
    "video.film.run"
  ],
  "words": 900
}
---

## Task
Plan a new {{film_label}} for {{brand}} ({{repo}}) in two turns: first ask the questions that change the film, then, once the answers come back, write the plan. Plan only; change nothing.

## Context
- Repo / brand: {{repo}} / {{brand}} (the name the viewer sees)
- Audience: {{audience}}
- Goal: {{goal}}
- Version: {{market_name}} · {{language}} · {{dialect}} dialect
- Price: {{price_line}}
- Destination: {{platform}} · {{format}} · {{length}}
- Video settings: {{settings}}
- Source video: {{source}}
- Open projects ({{line}} line): {{projects}}
- Why this film: {{why}}
- The request's settings (kind, audience, version, platform, shape, length, look, voice, captions, music) were already chosen in the app and are given above. Do not ask about them again: turn 1 asks only what still changes the film.
- The lane (this film type's recipe: the tools, model lanes, effort and gates it was built for; the journey follows it, and a step it skips is left out):

{{recipe}}

- Today: {{today}}. If an open project above matches this film type, say so and propose continuing it instead.

## References
- Open projects: already listed in Context, so do not run `produce list`. For a match, run `node ~/.claude/skills/produce/scripts/produce.mjs status <ID> --json` and read its project folder (reference video, transcript, script, asset manifest).
- If a source video is given, it is the script and the voiceover; plan the picture over its timing. For a music reel it is only the track; scenes turn on its phrases.
- `~/{{repo}}/AGENTS.md` and `brand/kit.json`, if present, win here.
- Brand kit (identity): {{brand_kit_url}}
- Markets (price, currency, dialect): {{markets_url}}
- Real captures: look in ~/media/{{repo}}/ before proposing any new capture.
- Reference film (only when no source video is given): the latest video the team approved in the WhatsApp group «المدرسة 2.0», raised to a cinematic level with 3D characters. A WhatsApp video is pulled with `wa-pull.py` and seeded with `produce from-reference <ID> <video>`; both are actions that need the person's yes first.

## Constraints
- Gather read-only first and say in one line what you read. Do not create a project, render, or call any tool that writes.
- List every action that needs the person's yes under "actions I need your OK for", each with its exact command.
- Reply in English; the film's version language applies only to the film's own words.
- Write the plan in your reply only; do not write a plan file.

## Deliverable
**Turn 1: questions only.** After the read-only gathering, write one line saying what you read and what you found (an existing project, the reference status), then end the turn with a `kun-questions` block (the protocol in CLAUDE.md): up to three questions in all that change the film, each option a real choice, the recommended option first with "(Recommended)" at the end of its label. No brief, no journey and no plan in this turn. Never write the questions as prose.

Lane questions: {{lane_questions}}

A lane question replaces any generic question about the same choice (audience, goal, destination, shape, length), so the total stays at three; with none listed above, ask only the generic ones.

**Turn 2, after the answers:** if an answer opens a new question that changes the film, ask it the same way. Otherwise write the plan:
- The brief in one line: what · for whom · which version · the goal · the destination.
- The journey as a numbered list: stage → tool → lane → gate → what is reused. Stages run request, research, brief, script, storyboard, assets, visual, audio, edit, render, qa, approval, cdn, publish; gates are script · look · version · publish.
- The actions that need the person's yes, each with its exact command. If a source video is given (not `none`), the first step is `node ~/.claude/skills/produce/scripts/produce.mjs init --brand {{line}} --identity {{identity}} --category {{film_type}} --subject <slug> --lang {{lang}} --markets {{market}}`, then `node ~/.claude/skills/produce/scripts/produce.mjs from-reference <ID> {{source}} --voiceover` (music reel: `--music` instead).
- The first step and what it produces, ending with the question "Shall I start with …?".
- After the journey and the first step, the turn ENDS with one fenced block with the info string `kun-plan`: JSON only, the last thing in the turn, nothing after it. List all 14 stages (request, research, brief, script, storyboard, assets, visual, audio, edit, render, qa, approval, cdn, publish); a stage with nothing special carries only its tool. Tool ids come from `departments/video/stages.json`, cheapest rung first. Free tools are the default. A paid tool is used only when the person has set it up on this machine (`node ~/kun/.claude/scripts/video-tools.mjs status <tool>` says ready); otherwise take the next free rung and never ask anyone to pay. Accepting the plan locks every stage from this block.

```kun-plan
{ "film": { "category": "<category>", "subject": "<slug>", "slug": "<slug>", "langs": ["<lang>"], "markets": ["<market>"] },
  "stages": { "<stage key>": { "decisions": { "<choice key>": "<value>" }, "tool": "<tool id>", "notes": "<one line>" } },
  "cost": ["<one line per capped resource, e.g. 9 stills in 1 Gemini window>", "$0"] }
```

Done when: the plan is written after the person's answers (the brief in one line, the numbered journey, the commands that need a yes, the first step) and ends with one valid `kun-plan` block listing all 14 stages; no project is created.
Stops at: the person's yes to "Shall I start with …?".
