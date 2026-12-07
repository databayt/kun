---
id: two-grades-one-room
guide: live-classes
probe: shared-rooms
fix: null
auto: false
---
# Two grades in one live room

## Recognise
- «صفين في غرفة وحدة» · «الصفين في نفس الغرفة» · «ليه الشعبتين مع بعض» · «غرفة واحدة لشعبتين»
- By design: the same teacher at the same start time in two sections is ONE class and ONE room.

## Check
Needed: `clash` is a real timetable error and gets another answer.
`node scripts/support/probe.mjs <school> shared-rooms --case <caseId> --who "[TEACHER_1]"`

## Read the result
- `shared-by-design` → exactly this case. Send Reply.
- `none` → no merged slots for this teacher. The problem is something else. Stop and ask.
- `clash` → the teacher has overlapping periods that do not start together: a real timetable error. Stop and ask.

## Fix
None. The school changes the timetable itself (different time or day for each section).

## Reply
دي حصة واحدة بالتصميم: لما المعلم نفسه يكون عنده شعبتين في نفس وقت البداية، المنصة بتجمعهم في غرفة واحدة. لو عايزين الفصل بينهم، خلّوا لكل شعبة وقتاً أو يوماً مختلفاً في الجدول الدراسي. وإن احتجتوا مساعدة في تعديل الجدول قولوا لينا.

## Stop and ask
- `clash` or `none`.
- The school wants the merge stopped without changing the timetable.
