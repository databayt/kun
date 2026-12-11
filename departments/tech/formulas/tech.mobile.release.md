---
{
  "id": "tech.mobile.release",
  "label": {
    "en": "Prepare an app release",
    "ar": "جهّز إصدار التطبيق"
  },
  "icon": "PackageCheck",
  "when": {
    "intent": "a new build of the mobile app is due"
  },
  "route": "plan",
  "subs": [
    "mobile"
  ],
  "gate": null,
  "slots": {
    "repo": {
      "context": "repo",
      "default": "hogwarts"
    },
    "platform": {
      "choice": [
        "android",
        "ios"
      ],
      "default": "android"
    },
    "version": {
      "ask": "the version to build, or next"
    },
    "today": {
      "context": "today"
    }
  },
  "drive": 0.5,
  "weight": 1,
  "role": "next",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "release the app",
      "new apk",
      "build the apk",
      "app store release",
      "play store release",
      "new app version"
    ],
    "ar": [
      "إصدار التطبيق",
      "نسخة جديدة من التطبيق",
      "ارفع التطبيق",
      "ابن نسخة التطبيق"
    ]
  },
  "next": ["tech.mobile.review"]
}
---

## Task
Prepare release {{version}} of the {{platform}} app of {{repo}}: build, sign, check, and stop before the store.

## Context
- Repo: {{repo}}
- Platform: {{platform}}
- Version: {{version}}
- Today: {{today}}

## References
- The repo's release script and its notes (CLAUDE.md, the release section)
- The store listing: the brand's own developer account, never another school's

## Constraints
- Build from main at a clean tree; the version and build number go up together.
- Never publish to a store: the upload is a step that waits for the owner's yes.
- Signing keys stay in the Keychain; never print or commit them.

## Deliverable
- The signed build, its path and size, the version and build number, and what changed since the last release.
- One line for the owner: what to approve to publish it.

Done when: the signed build exists with its version, build number, size and change list, and the approval line is written.

Stops at: the owner's yes before any upload to a store.
