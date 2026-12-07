---
id: make-admin
guide: roles
probe: teacher-classes
fix: set-role
auto: false
---
# Make a teacher an admin

## Recognise
- «خلّوه مدير» · «نجعل الأستاذة مديرة» · «صلاحيات المدير للمعلم» · «عايزين نديه صلاحية الإدارة»
- An admin sees everything: finance, members, settings. A person always approves it.

## Check
`node scripts/support/probe.mjs <school> teacher-classes --case <caseId> --who "[TEACHER_1]"`
(the answer names the current role)

## Read the result
- `has-classes`, `no-classes` → the account exists. If the role is TEACHER, go to Fix.
- `no-login` → no account yet. Do `first-login` first (see the new-teacher playbook). Stop and ask.
- `inactive` → Stop and ask.
- `not-found`, `ambiguous` → Stop and ask.

## Fix
`node scripts/support/fix.mjs <school> set-role --case <caseId> --who "[TEACHER_1]" --role ADMIN`
Dry run first; a person's Apply runs it with `apply --expect <hash>`. Only TEACHER and ADMIN switch. The person must sign in again.

## Reply
تمام، أدينا [TEACHER_1] صلاحية المدير. المطلوب تسجيل خروج ودخول مرة واحدة بنفس البيانات عشان تظهر الصلاحية الجديدة. وتقدروا بعد كده تغيّروا الأدوار بنفسكم من «المدرسة ← الأعضاء ← تغيير الدور».

## Stop and ask
- Always: who asked, and whether the school owner agrees.
- Any role other than TEACHER and ADMIN.
