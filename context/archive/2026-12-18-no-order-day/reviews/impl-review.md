<!-- IMPL-REVIEW-REPORT -->

# Implementation Review: Mark a whole day or a single meal as not ordered

- **Plan**: context/changes/no-order-day/plan.md
- **Scope**: Full plan
- **Reviewed phases**: 1, 2, 3, 4
- **Date**: 2026-12-20
- **Verdict**: APPROVED
- **Findings**: 0 critical, 1 warning, 3 observations

Findings already FIXED or ACCEPTED in `impl-review-phase-1.md` to `impl-review-phase-3.md` are not repeated. Gates run: `npx supabase db reset`, `npx supabase test db` (389 tests, PASS), `npm run test:replay` (PASS), `npm run lint` (0 errors; 2 warnings in `src/lib/report-handled-error.ts`, which this change doesn't touch), `npm test` (452 passed), `npm run build`, `npm run smoke` against a preview on 4322 (all steps passed), `npm run test:e2e` on 4325 (5 passed), `npx prettier --check docs context/foundation/prd.md` (PASS).

## Verdicts

| Dimension           | Verdict |
| ------------------- | ------- |
| Plan Adherence      | WARNING |
| Scope Discipline    | PASS    |
| Safety & Quality    | PASS    |
| Architecture        | PASS    |
| Pattern Consistency | PASS    |
| Success Criteria    | PASS    |

## Findings

### F1 — docs/testing.md and README lag the new tests and feature

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: docs/testing.md:18, docs/testing.md:94-97, docs/testing.md:104; README.md (Documentation)
- **Detail**: The plan didn't list `docs/testing.md`, but the repo rule says docs change with behaviour in the same PR. It still says "Three specs:" (there are four; `tests/e2e/not-ordered.spec.ts` is missing). It also says `exposed_surface.test.sql` pins "the three tables with RLS on" (it now pins four). The smoke coverage list has no not-ordered bullet, and the Isolation bullet doesn't mention marking. The README's `docs/api.md` and dev-walkthrough bullets don't mention not-ordered marks.
- **Fix**: Update `docs/testing.md` (four specs plus a bullet for the new spec, four tables, a "Not ordered" smoke bullet, marking in Isolation) and add "not-ordered marks" to the two README bullets.
- **Decision**: FIXED — docs/testing.md: four specs plus the not-ordered spec, four tables, a "Not ordered" smoke bullet, marking in Isolation; README bullets mention not-ordered marks

### F2 — Two "Not ordered" statements in docs/api.md are too absolute

- **Severity**: 🔍 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: docs/api.md (Not ordered → Controls, Re-sends)
- **Detail**:
  - "Undo on a meal brings back the dish that was chosen" doesn't always hold. A re-pick of an unsaved upcoming week (`private.repick_unsaved_upcoming`, migration :96-101) clears `is_chosen` on every slot, marked ones included. A re-delivery re-creates the options. Undo then shows the current pick.
  - "Undoing the whole day removes it" holds only while the plan still offers a meal on that date. If a re-send dropped the whole day, `v_slots = 0` and the call answers 404 (migration :147-156).
- **Fix**: "brings back the meal's chosen dish (on an unsaved upcoming week, its current suggested pick)"; "undoing the whole day removes it, while the day still has a meal".
- **Decision**: FIXED — both qualifiers added to docs/api.md Not ordered

### F3 — "Next week" recency notes are stale after a mark on a saved plan

- **Severity**: 🔍 OBSERVATION
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality
- **Location**: src/components/hooks/usePlanChoices.ts:107-141
- **Detail**: A saved upcoming plan's own earlier days count toward recency, and `get_plan_recency` now skips marked slots. `markNotOrdered` updates only the marks, and the 200 response carries no recency. So a later day keeps "In your plan N days earlier" for a meal now marked, until the next swap or a reload.
- **Fix A ⭐ Recommended**: Document it in docs/api.md Not ordered → "After a mark" ("recency notes on 'Next week' update on the next swap or reload").
  - Strength: One sentence; matches the documented "new picks show on reload" behaviour for late ratings.
  - Tradeoff: The stale note stays.
  - Confidence: HIGH — cosmetic, self-heals, 2–4 users.
  - Blind spot: None significant.
- **Fix B**: Return recency from the route (as `handlePlanSave` does) and call `setRecency` on success.
  - Strength: The editor stays exact.
  - Tradeoff: Changes the route's response contract, docs, smoke and unit tests, and adds a query to every mark.
  - Confidence: MED — needs a service and route change after review.
  - Blind spot: Recency on a not-saved plan is empty anyway, so this only helps saved weeks.
- **Decision**: FIXED — via Fix A: docs/api.md "After a mark" says the notes catch up on the next swap or reload

### F4 — A meal marked on another device shows "Rating for this meal has closed"

- **Severity**: 🔍 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/components/hooks/useMealRating.ts:205-208
- **Detail**: `rate_meal` now raises 409 `not_rateable` for a marked slot. A stale page (the meal was marked in another tab or device) maps it to "Rating for this meal has closed.", although the window is open. The same page can't hit this, since a mark reloads it.
- **Fix**: Accept as is (rare, and a reload shows the mark).
- **Decision**: ACCEPTED — rare, and a reload shows the mark
