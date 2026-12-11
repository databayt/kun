---
{
  "id": "tech.mobile.review",
  "label": {
    "en": "App releases this week",
    "ar": "إصدارات التطبيق هذا الأسبوع"
  },
  "icon": "ClipboardList",
  "when": {
    "intent": "read the mobile sub's two numbers: what is live in the stores and the open app defects"
  },
  "route": "plan",
  "subs": [
    "mobile"
  ],
  "gate": null,
  "slots": {
    "brand": {
      "ask": "the brand whose app to read, or all",
      "default": "all"
    },
    "login": {
      "context": "login"
    },
    "today": {
      "context": "today"
    }
  },
  "drive": 0.7,
  "weight": 1,
  "role": "next",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "app store status",
      "what is live in the stores",
      "open app defects",
      "which app version is live",
      "app release status"
    ],
    "ar": [
      "حالة المتجر",
      "ما الموجود في المتاجر",
      "أخطاء التطبيق المفتوحة",
      "أي نسخة من التطبيق في المتجر",
      "حالة إصدار التطبيق"
    ]
  },
  "next": [
    "tech.mobile.fix",
    "tech.mobile.release"
  ]
}
---

## Task
State the mobile sub's two numbers for {{brand}}: the app releases live now, and the open app defects, each with the date it was read, so {{login}} sees whether the apps are moving.

## Context
- Today: {{today}}
- Android: each brand's app is published by `release-school.sh`, which writes a `version.json` (the in-app update channel) on the CDN. iOS: builds go through TestFlight and the iOS changelog records each one.
- A defect is an open issue in the Android or iOS app repo that is not a feature request.

## References
- Android release script and its published paths: `~/android-app/scripts/release-school.sh` (repo databayt/android-app)
- iOS archive script and changelog: `~/ios-app/scripts/archive-for-testflight.sh`, `~/ios-app/CHANGELOG.md` (repo databayt/ios-app)
- Open defects: `gh issue list --repo databayt/android-app --state open` and the same for databayt/ios-app

## Constraints
- Take each version from the file or the issue list that holds it and give its date; when nothing recent records a store state, report UNMEASURED, because a store listing nobody read is a guess.
- Read only: upload nothing and open no store console, because a release waits for the owner's yes.
- Name a brand by its short handle only, because this repo is public.

## Deliverable
- Two lines: releases live (version and date per platform) and open defects (count, oldest first).
- One line: what moved them, or why they did not move.
- The next move named by its formula (`tech.mobile.fix` or `tech.mobile.release`).

Done when: both numbers are stated with their read dates, or marked UNMEASURED with the reason, and the next move is named.
