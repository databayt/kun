<!-- kun-task: databayt/codebase#5 repos= -->
# epic: codebase as the lab — versioned registry, product sync, on-air services (pilot: report-an-issue)

databayt/codebase#5 · https://github.com/databayt/codebase/issues/5

Department: tech · Sprint: none · Priority: P1

Read KNOWLEDGE.md in this folder first if it exists.

## The issue

Codebase becomes the lab: every atom, template and block is built and maintained here, installed into the databayt products, and kept in step from here. Logic that must change everywhere at once runs as a hosted service, so a fix goes out to every app at once ("on air").

Decision: `kun/.claude/memory/decisions/2026-12-02-codebase-lab-distribution.md` (D-20261202-codebase-lab-distribution).

## Phases

- [ ] **1. Record.** Decision written, this epic.
- [ ] **2. Foundation.**
  - [ ] Sync shadcn 4.21.4 → 4.23.1 with a three-way merge against a pinned pristine snapshot (`cn` package, Base UI changes).
  - [ ] Replace the prose divergence list with `docs/upstream-divergences.json`, checked in CI.
  - [ ] Give every registry item a version and a content hash, and publish `public/r/versions.json`.
  - [ ] Define the `codebase.lock.json` format and build `codebase status | update` (three-way merge per file, build check, commit to main).
  - [ ] A weekly drift job opens an issue per repo that is behind.
- [ ] **3. Report service + block.**
  - [ ] Build `services/report`, its own Worker at report.databayt.org, merging kun's pipeline and tests with hogwarts' fork.
  - [ ] Per-app keys; a single GitHub token held only in the service.
  - [ ] An explicit tenant id, replacing the host allowlist.
  - [ ] A support/bug classifier: support → `support` + `dept:support`, bug → `report` lane.
  - [ ] An audit table for rejects; honest "received" message to the reporter.
  - [ ] A reporter loop: a reference per report, `GET /v1/reports/mine`, and a webhook on issue close.
  - [ ] A thin `report-issue` block capturing an opt-in screenshot (R2), console errors, route, versions, device, locale and an optional voice note. Arabic RTL first.
- [ ] **4. Rollout.**
  - [ ] kun, mkan, seek.
  - [ ] space.
  - [ ] hogwarts, after 21:00; `api/mobile/report` becomes a proxy.
  - [ ] Then shifa, food, marketing.
  - [ ] Remove each repo's local pipeline and token once its reports flow through the service.
- [ ] **5. Next items through the same path:** auth, the header/footer shell, the i18n switcher, then loading/blur-image/icons.

## Done when

- All current apps report through the one service.
- Support reports show in the support desk (`loop.mjs pull`).
- `codebase status` shows every repo current.
- A classifier change ships with one Worker deploy and no app deploy.

<!-- kun: task=codebase-lab-epic -->

## Kun block

- Repos (opened with the session): none
- Items: none
- After: none

## Recent comments

### abdout · 2026-12-04T21:59:42Z

started on abdout's machine
