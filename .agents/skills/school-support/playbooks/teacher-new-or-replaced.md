---
id: teacher-new-or-replaced
guide: add-teacher
probe: teacher-classes
fix: first-login, move-classes
auto: false
---
# A new teacher, or one who replaces another

## Recognise
- «معلمة جديدة» · «المعلم الجديد ما شايف جدوله» · «بدلنا المعلم» · «الأستاذ مشى والأستاذة بدله» · «ما قدرت تدخل الحصة»
- Replacing a teacher changes the timetable, the subject assignment and today's still-scheduled rooms.

## Check
Run it on the NEW teacher:
`node scripts/support/probe.mjs <school> teacher-classes --case <caseId> --who "[TEACHER_1]"`

## Read the result
- `no-login` → no account yet. First `first-login`, then the classes.
- `no-classes` → account fine, nothing assigned. Fix with `move-classes`; the sections must be named by the school.
- `has-classes` → already assigned. Ask what exactly fails. Stop and ask.
- `inactive` → the teacher is ended in the records. Stop and ask.
- `not-found` → no teacher record yet. A person adds it in the dashboard (name, subjects). Stop and ask.

## Fix
1. `node scripts/support/fix.mjs <school> first-login --case <caseId> --who "[TEACHER_1]"`
2. `node scripts/support/fix.mjs <school> move-classes --case <caseId> --from "[TEACHER_2]" --to "[TEACHER_1]" --sections all`
Each is a dry run, then its own Apply with `apply --expect <hash>`. Refused with `clash` or `splits-combined-class`: a person decides.

## Reply
تم تجهيز [TEACHER_1]: الحصص اتنقلت وبيانات الدخول جاهزة. الرقم السري ما بنكتبه في القروب، بنسلمه للإدارة. وعند أول دخول المنصة بتطلب كلمة مرور جديدة.

## Stop and ask
- Which sections move, when the school did not say.
- A teacher with only some sections moving, or a clash.
