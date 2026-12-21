---
{
  "id": "sales.line.pause",
  "label": {
    "en": "Pause or resume the line",
    "ar": "أوقف الخط أو استأنفه"
  },
  "icon": "PauseCircle",
  "when": {
    "intent": "pause or resume the outreach line, a batch or the daily cap"
  },
  "route": "plan",
  "gate": null,
  "slots": {
    "action": {
      "choice": [
        "pause",
        "resume",
        "stopWave",
        "startWave",
        "setCap"
      ],
      "default": "pause"
    },
    "wave": {
      "ask": "the batch number, for stopWave or startWave; leave empty otherwise",
      "default": "none"
    },
    "cap": {
      "ask": "the new daily cap, for setCap; leave empty otherwise",
      "default": "none"
    },
    "login": {
      "context": "login"
    },
    "today": {
      "context": "today"
    },
    "funnel_doc_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/docs/sales-journey.mdx"
    }
  },
  "drive": 0.8,
  "weight": 1,
  "role": "next",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "pause the line",
      "resume the line",
      "stop the wave",
      "start the wave",
      "set the daily cap",
      "line controls",
      "stop sending"
    ],
    "ar": [
      "أوقف الخط",
      "استأنف الخط",
      "أوقف الموجة",
      "شغّل الموجة",
      "حدد السقف اليومي",
      "إيقاف الإرسال"
    ]
  },
  "next": [
    "sales.wave.report"
  ]
}
---

## Task
Apply one line control for {{login}}: {{action}} (batch {{wave}}, cap {{cap}} where they apply). Read the line state first and show it before and after.

## Context
- Today: {{today}}
- The line is the live outreach sender. Its state is: paused or running, the daily cap, the quiet hours, and the batches that are stopped.
- Pausing and stopping only ever make the line quieter. Resuming, starting a batch or raising the cap makes it send more, so those need a yes.

## References
- The sales journey, gates and safety rules: {{funnel_doc_url}}

## Constraints
- Ask {{login}} for a yes before any action that changes what is sent; state in one line what will change. Pause and stopWave may be done at once when {{login}} asked for them.
- Never raise the cap past the ramp the approved batch allows, and never lift a pause that someone else set without telling them, because the ramp protects the sender's standing and the other person may have paused for a reason.
- The line's secret never appears in the chat, an issue or a note.

## Deliverable
- The line state before and after: paused, cap, quiet hours, stopped waves.
- One line saying what was done and who asked.

Done when: the line state before and after the action is shown, and one line says what was done and who asked.
