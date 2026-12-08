---
id: install-app
guide: install-app
probe: device
fix: null
auto: true
---
# Installing the school app

## Recognise
- «رابط التطبيق» · «ما قادر أنزل التطبيق» · «تم حظر التطبيق» · «التطبيق ضار للجهاز» · «بتقول افتح التطبيق» · «نزّل التطبيق»
- Android only; the app comes from the school's own link, not the Play store. iPhone and computer use the browser.

## Check
Optional, the answer is the same without it:
`node scripts/support/probe.mjs <school> device --case <caseId> --who "[STUDENT_1]"`

## Read the result
- `android-no-app` → needs the app. Send Reply with the link tag.
- `app-used` → already installed; an old version may need «تحديث الآن». Send Reply.
- `web-only` → likely iPhone or computer: no app needed.
- `never-seen` → Stop and ask.

## Fix
None.

## Reply
رابط تطبيق المدرسة: [APP_LINK]. بعد التنزيل لو طلع تحذير «التطبيق ضار» اضغطوا «مزيد من التفاصيل» ثم «التثبيت على أي حال»، التطبيق آمن بس ما في المتجر. وادخلوا باسم المستخدم، الرقم الفي البطاقة، ما الإيميل. والآيفون والكمبيوتر ما يحتاجوا تطبيق، يفتحوا موقع المدرسة.

## Stop and ask
- The install still refuses: Play Protect or Samsung Auto Blocker steps are in the guide; ask for a screenshot.
