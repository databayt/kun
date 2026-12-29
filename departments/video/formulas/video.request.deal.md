---
{
  "id": "video.request.deal",
  "label": {
    "en": "Film for a deal",
    "ar": "فيلم لصفقة"
  },
  "icon": "Handshake",
  "when": {
    "intent": "a company or deal in the CRM asked for a film, nothing started yet",
    "project": "any"
  },
  "route": "do",
  "gate": null,
  "slots": {
    "company": {
      "ask": "the company or school name, as the CRM has it",
      "q": {
        "en": "Which company or school?",
        "ar": "أي شركة أو مدرسة؟"
      }
    },
    "market": {
      "choice": [
        "sd",
        "sa",
        "ae",
        "eg",
        "rw"
      ],
      "default_by_repo": {
        "hogwarts": "sd",
        "mkan": "rw",
        "kun": "sd"
      },
      "default": "sd",
      "q": {
        "en": "Which market?",
        "ar": "لأي سوق؟"
      }
    },
    "segment": {
      "ask": "its segment or size, e.g. private school, 600 students",
      "default": "not stated",
      "q": {
        "en": "Its segment or size?",
        "ar": "ما شريحتها أو حجمها؟"
      }
    },
    "objection": {
      "ask": "the objection or question the film should answer, e.g. what do fees cost and how do parents pay",
      "q": {
        "en": "What should the film answer?",
        "ar": "ماذا يجب أن يجيب الفيلم؟"
      }
    },
    "crm_record": {
      "ask": "the CRM record as object and id, e.g. company 8f2c… (optional)",
      "default": "none",
      "q": {
        "en": "Which CRM record? (optional)",
        "ar": "أي سجل في النظام؟ (اختياري)"
      }
    },
    "film_type": {
      "choice": [
        "spotlight",
        "tutorial",
        "pitch",
        "product"
      ],
      "default_by_repo": {
        "hogwarts": "spotlight",
        "mkan": "pitch",
        "kun": "product"
      },
      "default": "spotlight",
      "q": {
        "en": "Which kind of film? (tutorial when the ask is how do I)",
        "ar": "أي نوع؟ (شرح عندما يكون السؤال كيف أفعل)"
      },
      "choice_ar": [
        "تسليط الضوء",
        "شرح",
        "عرض",
        "منتج"
      ]
    },
    "subject": {
      "ask": "the product block the film is about, as a short slug (attendance, fees, timetable, exams)",
      "default": "main",
      "q": {
        "en": "Which product block?",
        "ar": "أي جزء من المنتج؟"
      }
    },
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
    "audience": {
      "choice": [
        "school owners and principals",
        "property owners and brokers",
        "founders and team leads",
        "parents of children aged 2 to 7"
      ],
      "default_by_repo": {
        "hogwarts": "school owners and principals",
        "mkan": "property owners and brokers",
        "kun": "founders and team leads",
        "sajiyah": "parents of children aged 2 to 7"
      },
      "default": "school owners and principals"
    },
    "langs": {
      "choice": [
        "ar,en",
        "en"
      ],
      "default_by_repo": {
        "hogwarts": "ar,en",
        "mkan": "en",
        "kun": "ar,en"
      },
      "default": "ar,en"
    },
    "markets_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/media/markets.json"
    },
    "brand_kit_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/media/brand-kit.json"
    }
  },
  "order": [
    "company",
    "objection",
    "market"
  ],
  "intro": {
    "en": "A film request for one deal, opened and left at the request stage. Three quick questions.",
    "ar": "طلب فيلم لصفقة واحدة، يُفتح ويتوقف عند مرحلة الطلب. ثلاثة أسئلة سريعة."
  },
  "drive": 0.35,
  "weight": 1,
  "role": "start",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "this school asked for a video",
      "the deal needs a film",
      "customer asked for a video about",
      "request a video for this deal",
      "prospect wants a video that answers"
    ],
    "ar": [
      "المدرسة طلبت فيديو",
      "الصفقة تحتاج فيلم",
      "العميل طلب فيديو عن",
      "اطلب فيديو لهذه الصفقة"
    ]
  },
  "next": [
    "video.stage.research"
  ]
}
---

## Task
Open a film request for the deal with {{company}} ({{market}}): a {{film_type}} film for {{brand}} that answers "{{objection}}". Open the request, record where it came from, and stop.

## Context
- Repo / brand: {{repo}} / {{brand}} (the name the viewer sees) · production line: {{line}}
- The deal: {{company}} · market {{market}} · segment or size: {{segment}}
- CRM record: {{crm_record}}
- The question the film must answer: {{objection}}
- Film type: {{film_type}} (use tutorial when the ask is "how do I...") · product block: {{subject}}
- Audience: {{audience}}
- Stage: 01 request, the first of 14

## References
- Ledger: `~/.claude/skills/produce/scripts/produce.mjs` (its header lists every command)
- Markets: {{markets_url}}
- Brand kit: {{brand_kit_url}}
- The film reaches sales only through `node scripts/video-funnel.mjs link <film-id> --variant <v>`, after it ships; see content/docs/video/crm.mdx

## Constraints
- Run `produce list --json --repo {{line}}` first. If an open project already covers this film type and product block, stop and report it; never create a second one.
- One project per film. Market versions are variants inside it.
- `produce init` has no field for the CRM source. After it runs, add one `source` object to `01-brief/request.json` and change nothing else in that file: `{ "kind": "crm", "system": "twenty", "record": "{{crm_record}}", "company": "{{company}}", "market": "{{market}}", "segment": "{{segment}}", "objection": "{{objection}}" }`. Leave `record` as "none" when no record was given. Read the CRM, never write to it.
- Stop after the request stage: no research, script, capture or any heavy stage. Plan the later stages only when a person asks.
- Do not promise a delivery date or a price anywhere, in the request or in any reply.
- Claims in the film come only from real captures of the product. No real student, parent or staff data.
- The department never approves: every gate stays with a person.
- Append anything that slowed you down to `09-quality/friction.md` in the project.

## Deliverable
- Run `node ~/.claude/skills/produce/scripts/produce.mjs init --brand {{line}} --category {{film_type}} --subject {{subject}} --lang {{langs}} --markets {{market}} --audience "{{audience}}" --objective "answer: {{objection}} (for {{company}}, {{segment}})"`.
- Add the `source` object above to `01-brief/request.json` of the new project folder under ~/media/_projects/.
- Report the project ID, the predicted CDN URLs (`produce url <ID>`), and the CRM record the film is tied to.

Done when: the project exists once in `produce list`, its `01-brief/request.json` carries the `source` object, no later stage has started, and the reply names the project ID and the CRM record.
