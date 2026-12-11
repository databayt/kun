# The unit standard (v1, 2026-12-11)

A unit is one word: `ceo`, a department, or a sub-department. The three sizes share one anatomy, so
a person or an agent who knows one knows them all. The word is the keyword, the label, the agent
and the menu entry. Plan and reasons: databayt/kun#249; sources in `content/docs/departments/shape.mdx`.

```
ceo                      the calls across departments
└─ department (8)        one axis each: surface, channel, craft, question
   └─ sub (33)           one seat, one head, at most five accountabilities
      └─ formula         the atom
```

Three levels is the maximum. A sub is pack data, never an orchestrator of its own.

## The card: what a unit is

The card says what the unit is for and where its edges are. It lives in `card` on the pack (a
department, `ceo`) and in `subs[].card` (a sub). The head is not on the card: `departments/team.json` names people.

| Key                     | Rule                                                                                                                                                                                                                         |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `purpose`, `purpose_ar` | One sentence. An outcome, not an activity: "A scored list of schools worth contacting", not "does lead generation"                                                                                                           |
| `owns`                  | At most six things: artifacts, queues, systems, repos. Nouns                                                                                                                                                                 |
| `not`                   | `[{ "what": "...", "to": "<unit>" }]`. The nearest things it does not own and the unit that does. This line is what stops two units doing one job                                                                            |
| `accountabilities`      | At most five. Each starts with a verb, and each has at least one formula                                                                                                                                                     |
| `in`, `out`             | `[{ "from" \| "to": "<unit>", "what": "..." }]`. What arrives and what leaves, by name: "the shortlist", "an approved quote"                                                                                                 |
| `metric`                | `{ "result": "...", "leading": "..." }`. One number that says the work paid off and one that moves first. A number someone can read today; add `"source"` when a file, a CRM view or a command gives it                      |
| `cadence`               | `[{ "id": "...", "when": "daily" \| "weekly:<sun..sat>" \| "monthly:<day or -N>", "what": "...", "formula": "<id>", "job": "<key>" }]`. `formula` and `job` are optional: `job` names the scheduled job that already does it |
| `gates`                 | What waits for a person, and who holds it                                                                                                                                                                                    |
| `split_when`            | Optional. The fact that would make part of this unit its own sub                                                                                                                                                             |

Write a card from what the unit does today (its formulas, jobs, issues and docs), not from a
textbook. A card with nothing live behind a line is wrong: delete the line.

### The unit's own word

A unit's name is a word people can say to reach it. For most subs the name is rare enough to route
from anywhere in a sentence ("voiceover", "curriculum"). Two kinds of unit have a name that would
steal ordinary sentences, and they are reached by **address** only:

- A sub that declares `"word": "door"` (`script`, `finance`, `product`). It is addressed by its name
  alone, or its name and a separator (a colon, a comma, a long dash, or a hyphen with a space after
  it): "script: the intro film", «السكربت، اكتب المقدمة». "Product-led growth" is a word, not an address. Anywhere
  else the name is an ordinary word, also as a plain opening word: "run this script" and "product
  shot of the dashboard" stay where they were typed. Its `keywords` still route from anywhere, so
  they are phrases, never the bare name.
- The root unit (`"level": "root"`), with every word it has: "ceo, what next" reaches it; "the CEO of
  the school asked for a quote" stays in sales. A prompt typed inside it never leaves, because its
  work names the departments all the time.

An address wins over the words of the department the prompt was typed in. `exam.mjs stay` checks the
other direction with which-department questions typed in their own department: the router may send
none of them elsewhere. A new unit adds its own probes (`q.shared.w…`) before it lands.

## The formula is the atom

Everything a unit offers is a formula seen from another side.

| Surface           | Is                                       | One source                                                                                            |
| ----------------- | ---------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Prompt formula    | the atom                                 | `departments/<d>/formulas/<id>.md`, written to `_shared/formula.md`                                   |
| Quick action      | a formula with preset slots, one tap     | `pack.quickActions[]`                                                                                 |
| Cron job          | a formula on a clock                     | registered in `.claude/engine.json → jobs`; shown by its unit in `settings.json → jobs[]` with `subs` |
| Issue             | a formula with an owner and a due date   | sprint tasks with `sub`; review issues from `cadence`                                                 |
| Inline suggestion | a formula noticed while typing           | the lane's formulas                                                                                   |
| Exam question     | a prompt and the formula that should win | `departments/<d>/bank.jsonl`                                                                          |

### Formulas

- **One home.** A formula id appears in exactly one `subs[].formulas` list, or in the pack-level
  `formulas` list when it belongs to the whole department (a work-order pickup, the video stage
  line). The header's `subs` is a filter ("also shown when this sub is picked") and must include the home.
- **Coverage.** A sub has at least three: one that starts its main job, one that follows up, one
  that reviews its metric. Beyond that minimum, add a formula only for a repeated ask (the prompt
  ledger, a sprint task) or for an accountability that has none, and say which in the commit.
- **`next`.** A header list of the formula ids that naturally follow. It may cross a sub boundary:
  score a lead → draw the shortlist → approve the wave.
- An id never changes and never moves to another department. Sprint tasks, fixtures and the ledger name it.

### Quick actions

- Each is one of three kinds: a formula, a page (`open`), or a tool (`exec`). A bare prompt with no
  formula behind it is not a quick action.
- Each keeps its own `id`, unique in the pack: the station log keys on it, and the board drops an
  action whose id is a formula already on the board. A formula action names its formula in
  `formula`; when its id is itself the id of that formula, `formula` may be left out. `set` presets
  slots. Two actions on one formula are two ids with the same `formula`.
- A formula action keeps its `prompt` and labels: the released app sends the prompt on a tap.
- Each names its home in `subs`. A sub has at least three.

### Jobs and issues

- A scheduled job carries `dept` and, when it serves one sub, `sub`. `owner` stays the repo that gets its alerts.
- `cadence.mjs` turns every unit's `cadence` into one review issue per department per week (monthly
  entries: one per month). A review issue carries the `standing` label and no `rate:` label: it is a
  rhythm, not priced work, and it earns no points. Sales and support reviews go to the private repo.

## The exam: how a unit is graded

A unit is graded on whether the right formula wins for the words a person would type.

- **A question** is one line of JSON in a bank:
  `{ "id", "prompt", "lang": "ar" | "en", "formula": "<id>" | null, "dept", "kind", "not", "split", "origin", "added" }`.
  `formula` is the one that should win; `null` means "no formula, this department" and then `dept`
  is required (`dept: null` too means "honestly ambiguous: nothing should be picked"). Sub and
  department are read from the formula's home, never stored, so moving a formula breaks no question.
- **Two banks.** `departments/<d>/bank.jsonl` holds the questions about that department's formulas.
  `departments/_shared/bank.jsonl` holds the questions about which department a prompt belongs to.
- **Kinds.** `paraphrase` (how a teammate would really ask; it does not contain a whole trigger
  phrase of its own formula) · `near-miss` (reads close to the formula in `not` but belongs to
  `formula`) · `labelled` (a recorded prompt someone labelled) · `ledger` (a real prompt and the
  formula that finally ran) · `regression` (a miss that happened).
- **Triggers are the control, not the exam.** The router matches on those strings, so a formula's
  own triggers pass by construction. The harness runs them as a positive control (expected: all
  pass, less the collisions) and never counts them in a grade.
- **Each formula a person asks for in words** has at least six paraphrases (three Arabic, three
  English) and two near-misses. Arabic is written the way the team types it: short, everyday, not a
  translation. A formula that shows only at a stage of a line (`when.stage_in`) is offered by state,
  not by words: it needs no paraphrases, and the board's own fixtures test it.
- **Whoever writes a formula does not write its questions.** Questions are written from the label
  and the intent by someone who is not tuning its triggers in the same sitting.
- **No personal data.** This repo is public: no names, phone numbers, school names or record ids
  in a prompt. Questions drawn from private work stay on the Mac or in the hub.
- **Split.** A question is `train` or `holdout`, set once and never changed. A question that
  arrives with a history keeps it: prompts that were already tuned against are `train`, prompts
  that were written and never tuned against are `holdout` (`origin` says where it came from). Every
  other question is split by `exam.mjs split` with a salted hash, about one in five to holdout.
  Nobody else sets it, and nothing that tunes the router reads the holdout.
- **What is graded.** Three layers, each reported per kind and per split, never as one number:
  `department` (is the prompt sent to the right department), `match` (in that department, does the
  right formula win), `board` (is the right formula among the three shown). Paraphrases avoid
  trigger phrases on purpose, so on a router that matches whole phrases their `match` grade starts
  low. That is the measurement: it is what a better reader has to raise.
- **Roll-up.** `_shared/exam.json` is the blueprint: a formula's quiz is its own questions; a sub's
  exam samples each of its formulas and adds their near-misses; a department's samples each sub and
  adds cross-sub questions; the company's (`ceo`) samples each department and adds the
  which-department questions. Sampling is seeded, so a run repeats. A result is a tree: a failing
  leaf is never averaged away.
- **Baselines.** A grade is compared with a stored baseline taken before the change. Between two
  baselines that are compared, no trigger or keyword of an existing formula changes for any other reason.
- **Grades gate autonomy.** A formula may run unattended only with zero wrong fires on its
  near-misses and five of five on at least five held-out prompts. Six written paraphrases give about
  one held-out prompt, so no formula passes on written questions alone: the five come from real
  prompts as the ledger grows. Until then every formula keeps its gate.

## Checks

```bash
node .claude/scripts/station.mjs lint            # formulas, packs, cards, homes, collisions
node .claude/scripts/exam.mjs lint               # the bank
node .claude/scripts/exam.mjs tree               # a grade per unit
```
