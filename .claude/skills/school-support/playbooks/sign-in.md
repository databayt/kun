---
id: sign-in
guide: login
probe: sign-in
fix: first-login
auto: false
---
# Sign-in trouble

## Recognise
- «ما قادر ادخل» · «الرقم السري ما شغال» · «الحساب غير موجود» · «كلمة المرور غلط» · «محاولات خاطئة كثيرة» · «الحساب موقوف»
- Never re-issue a PIN that works. Read the result first.

## Check
`node scripts/support/probe.mjs <school> sign-in --case <caseId> --who "[STUDENT_1]"`
(a teacher's tag works the same way)

## Read the result
- `works-recently` → they signed in within 7 days. Do NOT re-issue. Send the typing hints in Reply.
- `signed-in-before` → they signed in 7 to 14 days ago and never failed. The login works. Do NOT re-issue. Send Reply.
- `failing`, `no-attempts` → typing problem or never tried. Send Reply. Many failures and the hints do not help: a person decides on a new PIN.
- `locked-15min` → five wrong tries; it opens by itself after 15 minutes, or when the school resets the PIN.
- `suspended` → only the school lifts it. Stop and ask.
- `no-login` → no account yet. A teacher: Fix. A student or parent: no command exists; a person creates it from the dashboard. Stop and ask.

## Fix
Teachers with `no-login` only:
`node scripts/support/fix.mjs <school> first-login --case <caseId> --who "[TEACHER_1]"`
Dry run first; a person's Apply runs it with `apply --expect <hash>`. The PIN is never printed.

## Reply
سلام عليكم. جرّبوا لـ[STUDENT_1] كده: افتحوا عنوان المدرسة نفسه، واكتبوا في الخانة الأولى رمز الدخول المكوّن من ٦ أرقام، ما الإيميل ولا الاسم. وفي التطبيق اسم المستخدم هو الرقم الموجود في البطاقة. بعدها الرقم السري زي ما وصلكم. ولو كتبتوه غلط كتير بيقفل ربع ساعة، انتظروا وجرّبوا تاني. وإن ما زبطت قولوا لينا.

## Stop and ask
- Any PIN would be issued again to someone who signed in lately.
- `suspended`, or a student or parent without a login.
