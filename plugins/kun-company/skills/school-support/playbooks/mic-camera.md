---
id: mic-camera
guide: live-classes
probe: device
fix: null
auto: true
---
# Microphone or camera does not work

## Recognise
- «المايك ما شغال» · «الميكروفون أحمر» · «المايك بيقفل لوحده» · «الكاميرا ممنوعة» · «المايك ممنوع» · «ما سامع» · «ما شايف»
- Students join muted by design: the red microphone is pressed to speak. A blocked browser permission is the other usual cause.

## Check
Optional, the answer is the same without it:
`node scripts/support/probe.mjs <school> device --case <caseId> --who "[STUDENT_1]"`

## Read the result
- `android-no-app` → an Android phone using the browser. Live classes open in the app there: use the install-app playbook.
- `web-only` → a browser: the permission steps in Reply.
- `app-used` → the app: phone settings, app permissions. Reply covers it.
- `never-seen` → they have not opened the platform yet. Stop and ask.

## Fix
None.

## Reply
لو ظهرت «المايك ممنوع» أو «الكاميرا ممنوعة» اضغطوا الشارة الحمراء فوق في الحصة واتبعوا الخطوات. وفي الجوال: إعدادات الجوال ثم التطبيق ثم الأذونات، وفعّلوا الميكروفون والكاميرا. ولو الميكروفون أحمر بس اضغطوا الزر الأحمر تحت عشان تتكلموا. وما تفتحوا الحصة من داخل واتساب أو فيسبوك، افتحوها في كروم أو في تطبيق المدرسة. وإن ما اتحلت قولوا لينا.

## Stop and ask
- Still failing after these steps: ask for the exact message or a screenshot, and the phone model.
