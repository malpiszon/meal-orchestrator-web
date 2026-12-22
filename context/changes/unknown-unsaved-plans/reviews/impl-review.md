<!-- IMPL-REVIEW-REPORT -->

# Implementation Review: Never-saved started plans show unknown meals

- **Plan**: context/changes/unknown-unsaved-plans/plan.md
- **Scope**: Full plan
- **Reviewed phases**: 1, 2, 3, 4
- **Date**: 2026-12-21
- **Verdict**: APPROVED
- **Findings**: 0 critical, 0 warnings, 3 observations

Automated checks run for this review: `npx prettier --check docs context/foundation/prd.md`, `npx astro check` (0 errors, 0 warnings), `npm test` (23 files, 466 tests), `npx supabase test db` (PASS). Still pending: 3.2 (smoke and e2e in CI on the PR) and the post-push production count (ratings on never-saved started plans = 0), which is the only check of the migration's one-off cleanup (Phase 1 review chose not to test the `do` block).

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

### F1 — Deploy-order 409 check never recorded

- **Severity**: OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Success Criteria
- **Location**: context/changes/unknown-unsaved-plans/plan-brief.md:62
- **Detail**: The plan's Critical Implementation Details asked to check `MealRating`'s 409 handling for the window where the migration is live and the old Worker still shows faces on unknown weeks. The code handles it: `useMealRating.ts:73-75` locks the faces, reverts the optimistic rating and shows "Rating for this meal has closed." as a `role="alert"` (`MealRating.tsx:55-57`). Nothing in the change folder records that this was checked; `plan-brief.md:62` still says it "needs checking".
- **Fix**: Add a line to `change.md` Notes: checked, the old Worker shows "Rating for this meal has closed." and locks the faces; no code change.
- **Decision**: FIXED — note added to change.md Notes

### F2 — Walkthrough step 7 omits the dimmed history week

- **Severity**: OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: docs/dev-walkthrough.md:43
- **Detail**: Step 7 says the never-saved past week on `/history/<id>` "shows the week's meals and 'Not saved: suggested picks'". It now also shows each meal dimmed with "Suggested, not recorded" and no faces (`WeekPlan.astro` via `history/[id].astro:61`). Not wrong, incomplete; the plan's contract named only steps 8-9.
- **Fix**: Change to "it shows the week's meals dimmed, each with "Suggested, not recorded", and "Not saved: suggested picks"".
- **Decision**: FIXED — step 7 now names the dimmed meals and "Suggested, not recorded"

### F3 — Smoke has no local-only guard and now writes plan data with the service-role key

- **Severity**: OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: scripts/smoke.mjs:665-677, :1172-1189
- **Detail**: `playwright.config.ts:10-14` refuses a non-local `SUPABASE_URL`; `smoke.mjs` has no such guard and relies on how it is run (CI passes local values; the post-deploy production check is a separate light step). It already created users and reset passwords with the service-role key; this PR adds a PATCH of `weekly_plans.saved_at` past RLS, scoped to the smoke user's own plan id.
- **Fix**: Accept as is, or in a separate change add the hostname guard to full smoke runs (not to `KEEPALIVE_EXPECT_FAILURE`).
- **Decision**: FIXED — smoke.mjs exits unless SUPABASE_URL is 127.0.0.1 or localhost (keep-alive failure mode exempt); docs/testing.md env row updated
