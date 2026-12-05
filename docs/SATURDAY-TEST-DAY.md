# Saturday Test Day — live classes with real teachers

> **Goal:** use one full school Saturday to watch real teachers join and run their own live classes
> on Hogwarts, with one of us sitting in each class as a student to guide them and log every problem.
> **School:** مدارس الإبداع أونلاين (`alabidae.balqalam.com`) — client #1, 36 teachers.
> **Date:** the coming Saturday, 2026-11-14. Run it again weekly until the issue list is empty.

## How it works

1. Teachers do **nothing special**. They teach at the time on their timetable and join by clicking
   their class in the timetable (the "Join" pill / green banner).
2. One of us joins that same class **as a student**, says hello, and walks the teacher around
   (mic, camera, share screen, attendance, chat, ending the class). About **15 minutes**.
3. We write down every problem the teacher hits, as it happens.
4. Then we **move on to the next teacher** whose class is running in the same period.

## The key rule: one period holds more than one teacher

A period is 50–60 minutes. A walkthrough is 15. So one of us can cover **up to 3 teachers per period**:

| Minute | Team member is in | Doing                                           |
| ------ | ----------------- | ----------------------------------------------- |
| 0–15   | Teacher A's class | Join as student, guide A, log issues            |
| 15–30  | Teacher B's class | Same (B has already started; we join mid-class) |
| 30–45  | Teacher C's class | Same                                            |
| 45–end | Free              | Write up issues, rest, prep next period         |

Coverage per period = `min(teachers teaching in that period, team members × 3)`.
Two members in a period with 5 parallel classes covers 5–6 teachers. Prefer **starting with the
teachers who are most likely to struggle** (new to online, no login used yet) so we catch the
"first join" problem, which is the one that happens in the first 5 minutes of their class.

## Roles

| Role                    | Who                            | Job                                                                                                              |
| ----------------------- | ------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| **Guide** (one or more) | Team members                   | Sit in classes as a student, walk the teacher around, log issues                                                 |
| **Scribe / dispatcher** | One person, not in a class     | Owns the Saturday grid, tells each guide which class is next, keeps the issue sheet, answers "is it us or them?" |
| **Fixer**               | Abdout (or whoever is on code) | Takes the P0 issues live (cannot join / no audio / class won't start), pushes hotfix                             |
| **School contact**      | Sumaya / school admin          | Tells teachers beforehand, helps if a teacher is unreachable                                                     |

## The day

### Friday night (before)

- [ ] **Pull Saturday's real grid** from `/ar/timetable` for every grade (the bells in memory are from
      10-28 and may have changed). Build the table below: period → time → grade → teacher.
- [ ] **Assign guides to teachers** with the hop plan above. Mark every teacher with a status:
      _has logged in before_ / _never logged in_ (start with the second group).
- [ ] **Check the platform** is healthy before it matters: live-room server up (LiveKit on Hetzner),
      Join pill appears for a class that is today and inside its window, and one smoke test from a
      second device.
- [ ] **Guide accounts:** every guide needs a student login enrolled in the grades they will visit
      (so they show up in the class list). Use a separate browser profile per guide — the Balqalam
      cookie is shared across `*.balqalam.com` and a second sign-in will hijack the first tab.
      Mark the accounts as test so attendance and reports are not polluted; list them for cleanup.
- [ ] **Tell the teachers** in the teachers' WhatsApp group (Arabic voice note + text): tomorrow a
      member of our team will join your class as a student to help; just teach as usual; join from
      your timetable at your normal time. Reassure: this is help, not inspection.
- [ ] Prepare the **issue sheet** (below) and share it with the guides.

### Saturday (the day)

- **First period −15 min:** guides and dispatcher online, platform smoke test passes, issue sheet open.
- **Every period:** the dispatcher posts "Period N: guide X → teacher A (:00), B (:15), C (:30)".
  Guides join the class from the timetable, exactly as a real student would, so we also test the
  student side.
- **In the class (the 15 minutes):**
  1. Say hello in the chat, ask nothing technical yet — watch first.
  2. Did the teacher find Join? Start the class? Does audio/video work? Does the student list show?
  3. Offer the tour only after the teacher has tried on their own: share screen, attendance, chat,
     ending the class.
  4. Log each problem the moment it appears (below), then say goodbye and move on.
- **Break:** no class means no testing, use it for write-ups and the next batch of assignments.
- **P0 stops the line:** if a teacher cannot join or cannot be heard, the guide stays, the fixer is
  paged, and the next hop is delayed rather than skipped.

### Saturday night (after)

- [ ] Dispatcher consolidates the issue sheet: one line per problem, deduplicated, with how many
      teachers hit it.
- [ ] File GitHub issues in `databayt/hogwarts` (`bug` / `P0–P2`) for anything reproducible.
- [ ] Ack the school and thank the teachers in the group; ask for open feedback.
- [ ] Remove the test student accounts and anything they created.
- [ ] 15-minute debrief: what worked, which teachers still need a second visit.

## Issue sheet (one row per problem)

| Time | Period | Grade | Teacher | Guide | What happened | Severity | Device/browser | Screenshot | Fixed? |
| ---- | ------ | ----- | ------- | ----- | ------------- | -------- | -------------- | ---------- | ------ |

Severity: **P0** cannot join / start / be heard · **P1** works but confusing or broken part
(attendance, share screen) · **P2** polish.

## Saturday grid (fill Friday night)

| Period | Time | Grade | Teacher | Logged in before? | Guide | Visit time |
| ------ | ---- | ----- | ------- | ----------------- | ----- | ---------- |

## Success metrics

- Number of teachers visited (target: every teacher who teaches that Saturday).
- % who joined **without** our help vs. needed the tour.
- Time from class start to "class running" per teacher.
- P0/P1 issues found, and how many we fixed the same day.

## Open questions

- Exact Saturday grid and bells (not from memory) — dispatcher pulls it Friday.
- How many guides do we have? That sets the coverage number.
- Which student account each guide uses, and who creates them.
- Does the school want students in these classes, or an empty-room test? (The plan assumes real classes.)
- Where do issues live: the in-app report dialog, GitHub, or only the sheet?
