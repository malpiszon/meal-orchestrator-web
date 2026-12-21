<!-- IMPL-REVIEW-REPORT -->

# Implementation Review: Mark a whole day or a single meal as not ordered

- **Plan**: context/changes/no-order-day/plan.md
- **Scope**: Phase 1 of 4
- **Reviewed phases**: 1
- **Date**: 2026-12-19
- **Verdict**: APPROVED
- **Findings**: 0 critical, 0 warnings, 4 observations

## Verdicts

| Dimension           | Verdict |
| ------------------- | ------- |
| Plan Adherence      | PASS    |
| Scope Discipline    | PASS    |
| Safety & Quality    | PASS    |
| Architecture        | PASS    |
| Pattern Consistency | PASS    |
| Success Criteria    | PASS    |

## Findings

### F1 — Whole-day re-pick across several meals is untested

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Success Criteria
- **Location**: supabase/tests/not_ordered_marks.test.sql:291
- **Detail**: `private.repick_unsaved_upcoming` now takes `text[]`, but every test reaches it with one meal id (single-slot mark or `rate_meal`). A day mark that deletes ratings of two different meals, each offered by a different unsaved upcoming plan, is not exercised.
- **Fix**: Add a day mark over two rated slots with different meals and assert both upcoming plans are re-picked.
- **Decision**: FIXED — day mark over SOUP and STEW rated, re-picks T+28 and T+35 plans (break-checked: helper limited to the first id fails test 43)

### F2 — Re-send that drops and then restores a marked slot is untested

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Success Criteria
- **Location**: supabase/tests/not_ordered_marks.test.sql:350
- **Detail**: The migration header (lines 7–8) promises that a re-send dropping a slot keeps its mark and a later re-send bringing the slot back shows it again. The test's re-send keeps the marked slot, so that path is unpinned.
- **Fix**: Re-send the upcoming week without the marked slot (mark row stays), then with it (mark applies again).
- **Decision**: FIXED — re-send without T+21 lunch keeps the mark; re-send bringing it back marks it again

### F3 — Null `p_not_ordered` raising 22004 is untested

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Success Criteria
- **Location**: supabase/migrations/20261219120000_not_ordered_marks.sql:131
- **Detail**: The accepted choice that a null `p_not_ordered` raises instead of unmarking has no assertion.
- **Fix**: Add one `throws_ok(..., null::boolean)` → `22004` assertion (and bump the plan count).
- **Decision**: FIXED — throws_ok 22004 on a null p_not_ordered

### F4 — Plan contract wording lags the accepted adaptations

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: context/changes/no-order-day/plan.md (Phase 1 contract, `set_not_ordered`)
- **Detail**: The plan still says the function returns "the number of slots now covered" and deletes ratings "of the chosen options". The code returns the number of slots the call applied to (the offered slots for a day unmark) and deletes every rating in the slot. Related: a stale single mark on a slot a re-send dropped can't be unmarked singly (`not_found`), while a day unmark removes it. Phase 2's route and Phase 4's `docs/api.md` rely on this wording.
- **Fix**: Carry the actual return semantics and the stale-mark behaviour into Phase 2's route contract and Phase 4's `docs/api.md` section (Progress-only rule keeps the Phase 1 block read-only).
- **Decision**: FIXED — queued in follow-ups/review-fixes.md for Phase 2 and Phase 4
