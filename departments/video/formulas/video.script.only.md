---
{
  "id": "video.script.only",
  "label": {
    "en": "Video script",
    "ar": "سكربت فيديو"
  },
  "icon": "ScrollText",
  "when": {
    "intent": "only a short script, no production project"
  },
  "route": "do",
  "gate": null,
  "slots": {
    "repo": {
      "context": "repo",
      "default": "hogwarts"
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
    "brand_kit_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/media/brand-kit.json"
    },
    "markets_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/media/markets.json"
    },
    "product_domain": {
      "json": "content/media/brand-kit.json",
      "path": "brands.{{repo}}.domain"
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
    "destination": {
      "options": [
        {
          "value": "facebook-vertical",
          "label": {
            "en": "Facebook · vertical 9:16",
            "ar": "فيسبوك · عمودي 9:16"
          },
          "sets": {
            "platform": "Facebook",
            "format": "vertical 9:16, mobile"
          }
        },
        {
          "value": "instagram-vertical",
          "label": {
            "en": "Instagram · vertical 9:16",
            "ar": "إنستغرام · عمودي 9:16"
          },
          "sets": {
            "platform": "Instagram",
            "format": "vertical 9:16, mobile"
          }
        },
        {
          "value": "youtube-horizontal",
          "label": {
            "en": "YouTube · horizontal 16:9",
            "ar": "يوتيوب · أفقي 16:9"
          },
          "sets": {
            "platform": "YouTube",
            "format": "horizontal 16:9, desktop"
          }
        },
        {
          "value": "whatsapp-square",
          "label": {
            "en": "WhatsApp · square 1:1",
            "ar": "واتساب · مربع 1:1"
          },
          "sets": {
            "platform": "WhatsApp",
            "format": "square 1:1, mobile"
          }
        }
      ],
      "q": {
        "en": "Where will it play?",
        "ar": "أين سيُعرض؟"
      }
    }
  },
  "drive": 0.5,
  "weight": 1,
  "role": "start",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "video script",
      "write a video script",
      "script only",
      "script for a video",
      "voiceover script"
    ],
    "ar": [
      "سكربت فيديو",
      "اكتب سكربت فيديو",
      "سكربت فقط",
      "سكربت ٦٠ ثانية"
    ]
  },
  "order": [
    "audience",
    "market",
    "destination"
  ],
  "intro": {
    "en": "A 60-second script for one {{brand}} feature, built from what the product really has. Three quick questions to shape it.",
    "ar": "نص فيديو من ٦٠ ثانية لميزة واحدة في {{brand_ar}}، من واقع ما يقدمه المنتج. ثلاثة أسئلة سريعة لنضبطه."
  },
  "next": [
    "video.film.plan"
  ]
}
---

## Task
Write a 60-second video script for one {{repo}} feature: the idea, the shots and the voiceover.

## Context
- Repo / brand: {{repo}} / {{brand}} (the name the viewer sees)
- Audience: {{audience}}
- Version: {{market_name}} · {{language}} · {{dialect}} dialect
- Price, if the script mentions it: {{price_line}}
- Destination: {{platform}} · {{format}}
- Video settings: {{settings}}

## References
- Brand kit: {{brand_kit_url}}
- Markets: {{markets_url}}
- Product: {{product_domain}} and the product docs in the {{repo}} repo; real captures in ~/media/{{repo}}/

## Constraints
- Pick one feature the product really has and say which doc or capture proves it.
- Write for the ear, in {{language}}, in the market's dialect.
- This is a script only: do not create a production project.

## Deliverable
- The idea in one line · a shot table (time · what is shown · real capture or illustrative) · the voiceover, line by line · the call to action.

Done when: the reply holds the idea, the shot table with every scene marked real capture or illustrative, the voiceover line by line and the call to action; no project is created.
