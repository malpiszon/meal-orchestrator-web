<!-- IMPL-REVIEW-REPORT -->

# Implementation Review: Never-saved started plans show unknown meals

- **Plan**: context/changes/unknown-unsaved-plans/plan.md
- **Scope**: Phase 1 of 4
- **Reviewed phases**: 1
- **Date**: 2026-12-21
- **Verdict**: REJECTED
- **Findings**: 1 critical, 1 warning, 2 observations

## Verdicts

| Dimension           | Verdict |
| ------------------- | ------- |
| Plan Adherence      | PASS    |
| Scope Discipline    | PASS    |
| Safety & Quality    | PASS    |
| Architecture        | PASS    |
| Pattern Consistency | WARNING |
| Success Criteria    | FAIL    |

## Findings

### F1 — The CI migration replay breaks: the seed rates never-saved started weeks

- **Severity**: ❌ CRITICAL
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Success Criteria
- **Location**: supabase/replay/seed.sql:109-120, supabase/replay/checks.test.sql:30-34
- **Detail**: The plan doesn't mention the migration replay (`npm run test:replay`, run in CI at `.github/workflows/ci.yml:117-120`). The seed delivers its history and current weeks after they have started, so their `saved_at` is null. It saves only the upcoming week (`confirm_plan` at :119), then rates SOUP, CURRY, STEW and PIZZA for user A and WRAP for user B on those unsaved weeks.
  - **On this PR:** the seed runs at the previous version, then the cleanup block deletes every seeded rating, so `checks.test.sql` "ratings are unchanged" fails.
  - **From the next migration on:** this migration becomes the base, so the seed's `rate_meal` calls raise `not_rateable`. Because of `ON_ERROR_STOP` the seed aborts, and every later replay breaks.
  - **How this was confirmed:** by reading the seed and checks. The replay itself wasn't run, because it wipes the local database.
- **Fix A ⭐ Recommended**: Before rating, the seed saves its started weeks (`update public.weekly_plans set saved_at = now() where week_start <= pg_temp.d(0)`). It also adds one rating on a week left unsaved, wrapped so that `not_rateable` is ignored at newer bases. `checks.test.sql` then checks two things: ratings on plans that aren't unknown are unchanged, and no unknown plan holds a rating. Update the seed header ("RPCs only", with this one direct write as the exception) and `docs/testing.md` "Migration replay".
  - Strength: fixes the replay now and for later migrations. It also tests the cleanup block in CI, where today it is checked only by the production count after the push.
  - Tradeoff: two more seed/check edits (an exception-guarded `do` block, a reworded check) and a doc line.
  - Confidence: HIGH — `saved_at` has existed since the first migration, so a direct update is valid at every base version.
  - Blind spot: the seed's other snapshot checks ("chosen options unchanged", "plans keep saved_at") need re-reading against the extra rating, because the cleanup's re-pick may change an unsaved upcoming plan's choice. That is allowed for unsaved upcoming weeks, but the check must not catch it.
- **Fix B**: Only save the seed's started weeks before rating, and update the header and `docs/testing.md`.
  - Strength: the smallest change. The checks stay as they are.
  - Tradeoff: the cleanup block is never tested in CI. It relies on the subagent's hand-run test and the production count.
  - Confidence: HIGH.
  - Blind spot: None significant.
- **Decision**: FIXED via Fix B (seed saves the seed users' started weeks before rating; header and docs/testing.md updated; dry-run of the seed at the new version in a rolled-back transaction: 5 ratings, 0 unknown plans)

### F2 — Late-delivered unknown tests don't pin which option is chosen

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Pattern Consistency
- **Location**: supabase/tests/unknown_unsaved_plans.test.sql:88-101
- **Detail**: The `throws_ok … not_rateable` assertions on the late-delivered week assume LATE is the chosen option, but nothing checks that. If the default pick changed, a "not chosen" refusal would mask the saved_at guard. This is the same masking risk the fixture review checked across the other test files. It holds today, because LATE has score 8 and `pick_default_choices` picks it.
- **Fix**: Add a fixture `ok()` assertion that LATE is the chosen option on that week (plan(14) → plan(15)).
- **Decision**: FIXED (added fixture ok() that LATE is chosen; plan(15))

### F3 — In-flight rate_meal can slip a rating past the one-off cleanup

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: supabase/migrations/20261221120000_unknown_unsaved_plans.sql:87-108
- **Detail**: A `rate_meal` call that is still running on the old definition while the migration commits could insert a rating after the delete's snapshot. The block deletes and then locks upcoming plans `for update`, so a theoretical deadlock with a live `rate_meal` would abort the migration, and it can be retried. The production count after the push (expect 0) is the backstop. The cleanup logic itself was checked as correct: the predicate, the delete inside the FOR loop, the re-pick seeing the deletions, and an empty database.
- **Fix**: None in code; keep the planned post-push count, and rerun the delete block by hand if it isn't 0.
- **Decision**: ACCEPTED (no code change; post-push production count stays the backstop)

### F4 — Over-long fixture comment in date_boundaries

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Pattern Consistency
- **Location**: supabase/tests/date_boundaries.test.sql:91-92
- **Detail**: The edited comment is 168 characters, while neighbouring lines wrap at about 110, and it says "saved" twice.
- **Fix**: Rewrap to ~110 columns and drop the repeat.
- **Decision**: FIXED (comment rewrapped)
