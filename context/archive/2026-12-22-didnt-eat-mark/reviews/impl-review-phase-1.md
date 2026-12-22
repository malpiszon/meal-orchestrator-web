<!-- IMPL-REVIEW-REPORT -->

# Implementation Review: "Didn't eat" mark

- **Plan**: context/changes/didnt-eat-mark/plan.md
- **Scope**: Phase 1 of 4
- **Reviewed phases**: 1
- **Date**: 2026-12-22
- **Verdict**: APPROVED
- **Findings**: 0 critical, 0 warnings, 2 observations

## Verdicts

| Dimension           | Verdict |
| ------------------- | ------- |
| Plan Adherence      | PASS    |
| Scope Discipline    | PASS    |
| Safety & Quality    | PASS    |
| Architecture        | PASS    |
| Pattern Consistency | PASS    |
| Success Criteria    | PASS    |

Success criteria: 1.1, 1.2 (451 pgTAP tests), 1.3 (0 type errors, 466 unit tests) and 1.5 pass. 1.4 (migration replay) waits for the PR's CI.

## Findings

### F1 — The plan misstates what a code rollback shows

- **Severity**: 👁 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: context/changes/didnt-eat-mark/plan.md:296 (src/lib/ratings.ts:60, src/components/plan/WeekPlan.astro:45)
- **Detail**: Migration Notes say the old Worker shows a not-eaten meal as unrated. The old Worker embeds `meal_ratings(rating)`, so a mark arrives as `{ rating: null }`, and its day rules test `meal_ratings != null`. After a rollback, a day of marked meals would collapse as "All rated", and marking one not ordered would ask about a rating that doesn't exist. The faces inside do show as unrated; nothing crashes and no data is lost. It can't happen between the migration push and the deploy, as nothing writes marks yet.
- **Fix**: Correct the sentence in Migration Notes. No SQL change.
- **Decision**: FIXED

### F2 — The migration replay carries no not-eaten mark

- **Severity**: 👁 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Success Criteria
- **Location**: supabase/replay/seed.sql:168, supabase/replay/checks.test.sql:32
- **Detail**: The seed stores only real ratings, and the snapshot doesn't compare `not_eaten`. That is right for this migration, as the base version has no such column. A later migration that damaged marks would pass the replay. Not-ordered marks have the same gap.
- **Fix**: Skip it in this change. Extend the seed when a later migration touches `meal_ratings`; it then needs a base that has `mark_not_eaten`.
- **Decision**: SKIPPED
