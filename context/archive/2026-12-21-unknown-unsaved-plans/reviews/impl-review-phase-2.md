<!-- IMPL-REVIEW-REPORT -->

# Implementation Review: Never-saved started plans show unknown meals

- **Plan**: context/changes/unknown-unsaved-plans/plan.md
- **Scope**: Phase 2 of 4
- **Reviewed phases**: 2
- **Date**: 2026-12-21
- **Verdict**: APPROVED
- **Findings**: 0 critical, 1 warning, 3 observations

## Verdicts

| Dimension           | Verdict |
| ------------------- | ------- |
| Plan Adherence      | PASS    |
| Scope Discipline    | WARNING |
| Safety & Quality    | WARNING |
| Architecture        | PASS    |
| Pattern Consistency | PASS    |
| Success Criteria    | PASS    |

Automated: `npx astro check` 0 errors; `npm test` 465/465. Manual 2.2–2.5 confirmed by the user on local accounts.

## Findings

### F1 — Future days of an unknown week collapse, hiding their "…" menu

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality
- **Location**: src/components/plan/WeekPlan.astro:61
- **Detail**: Every slot of an unknown week is `unknown`, so `isDayFullyRated` is true for today and future days too; on Monday, Thursday already reads "Not recorded" closed. Marking a future day not ordered (the one action left on such a week) needs an extra tap to open the day. Saved weeks never collapse future days, since ratings need `meal_date <= today`. The plan says "its days open collapsed as 'Not recorded'" without distinguishing future days; the user saw this in the manual check and accepted it.
- **Fix A ⭐ Recommended**: Keep as is
  - Strength: Matches the plan's wording and the user's manual check; a week of suggestions reads as one compact list.
  - Tradeoff: Marking a future day takes one extra tap.
  - Confidence: MED — depends on how often future days get marked on an unsaved week.
  - Blind spot: No usage data on marking future days.
- **Fix B**: Collapse an unknown day only when `day.date <= today`
  - Strength: Future days stay open with their menu, like on a saved week.
  - Tradeoff: Extra condition in `WeekPlan`; Phase 3's e2e "Not recorded" check must target a past or today's day.
  - Confidence: HIGH — one-line change in the collapse condition.
  - Blind spot: Mixed open/closed days on one week may look inconsistent.
- **Decision**: ACCEPTED (Fix A) — every day of an unknown week collapses, as planned

### F2 — Unplanned `status` prop and outline score badge

- **Severity**: 💬 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Scope Discipline
- **Location**: src/components/plan/WeekPlan.astro:20,51; src/components/plan/MealSlot.astro:81
- **Detail**: `WeekPlan` gained an optional `status` prop (the plan didn't say where "This week"'s status goes; the eyebrow stays "This week"), and an unknown pick's score badge turns `outline`. Both benign and seen in the manual check.
- **Fix**: Accept; no change.
- **Decision**: ACCEPTED — benign, kept as is

### F3 — Not-ordered dialog can count ratings hidden on unknown slots

- **Severity**: 💬 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/components/plan/WeekPlan.astro (`dayRatedOptionIds`)
- **Detail**: Until the Phase 1 migration runs in production, an unknown slot may still hold a rating; `MealSlot` hides it, but `dayRatedOptionIds` still passes it to the not-ordered menu, which then asks "Its rating will be deleted." about a rating the user can't see. Transient (2 ratings, deleted by the migration before merge).
- **Fix**: Filter `!slot.unknown` in `dayRatedOptionIds`.
- **Decision**: FIXED — `dayRatedOptionIds` filters `!slot.unknown`

### F4 — No test for a late-delivered week (`week_start < today`)

- **Severity**: 💬 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Success Criteria
- **Location**: src/lib/plans.test.ts (`isPlanUnknown`)
- **Detail**: Tests cover saved started, unsaved starting today and unsaved upcoming; a never-saved week that started days ago is covered only implicitly by `<=`.
- **Fix**: Add one case: unsaved, `week_start` a few days before today → true.
- **Decision**: FIXED — added the late-delivery `isPlanUnknown` case
