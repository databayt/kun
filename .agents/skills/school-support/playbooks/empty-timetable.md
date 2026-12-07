---
id: empty-timetable
guide: timetable
probe: student-placement
fix: place-student
auto: false
---
# Empty timetable: the student has a grade but no section

## Recognise
- «جدول ابني فاضي» · «الطالب ما شايف حصص» · «ما ظهرت ليه حصص» · «لا حصص» · «الطالب الجديد ما عنده جدول»
- Usually a student added recently. A student with no section has no timetable and no live rooms.

## Check
`node scripts/support/probe.mjs <school> student-placement --case <caseId> --who "[STUDENT_1]"`

## Read the result
- `no-section` → the cause. Go to Fix.
- `placed` → placement is fine. Ask for a screenshot; a phone may show an old saved timetable offline. Stop and ask.
- `section-empty` → the section itself has no timetable yet. The school builds it. Stop and ask.
- `no-grade`, `section-wrong-grade` → the grade is wrong or missing. Stop and ask.
- `not-found`, `ambiguous` → the tag does not point to one student. Stop and ask.

## Fix
`node scripts/support/fix.mjs <school> place-student --case <caseId> --who "[STUDENT_1]"`
Dry run first. A person's Apply runs it with `apply --expect <hash>`.
Several sections in the grade → refused with `needs-section`; a person names the section.

## Reply
سلام عليكم. جدول [STUDENT_1] كان فاضي لأنه ما اتحدد ليه الفصل. حددناه الآن، وإن شاء الله يظهر الجدول بعد ما يقفل التطبيق ويفتحه من جديد. وعند إضافة أي طالب جديد اختاروا الصف والفصل مع بعض. ولو اتكرر الموضوع قولوا لينا.

## Stop and ask
- The grade has several sections: which one is the school's call.
- Any finding other than `no-section`.
