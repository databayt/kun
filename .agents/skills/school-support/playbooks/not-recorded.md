---
id: not-recorded
guide: live-classes
probe: class-session
fix: null
auto: false
---
# «لم تُسجَّل هذه الحصة»

## Recognise
- «لم تُسجَّل هذه الحصة» · «الحصة غير مسجلة» · «ما في تسجيل للحصة» · «وين تسجيل الحصة»
- It means no VIDEO recording exists. It does not mean the student missed the class.

## Check
`node scripts/support/probe.mjs <school> class-session --case <caseId> --who "[STUDENT_1]"`
(a teacher's tag works too; it reads the latest class of the last 3 days)

## Read the result
- `recording-off` → recording is off for that class. The class took place. Send Reply.
- `recorded` → a recording exists. Ask them to refresh the class page. Stop and ask.
- `recording-pending` → ended a few hours ago; the recording is still being prepared. Wait.
- `recording-missing` → recording was on but nothing arrived: a product fault. Stop and ask.
- `not-started`, `cancelled`, `failed`, `class-live` → the class did not run normally, or is running now. Stop and ask.
- `no-recent-class` → ask which class and day. Stop and ask.

## Fix
None. The school's manager turns recording on in the live settings.

## Reply
معليش، رسالة «لم تُسجَّل هذه الحصة» معناها إن تسجيل الفيديو متوقف في المدرسة، وما معناها إن الحصة فاتت أو إن الطالب غاب. الحصة اتعملت عادي. لو عايزين الحصص الجاية تتسجل، المدير يفعّل «التسجيل افتراضياً» من إعدادات «مباشر».

## Stop and ask
- Anything except `recording-off`.
- The school wants this past class recorded: it cannot be recorded after the fact.
