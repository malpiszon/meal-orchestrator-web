# Mark a whole day or a single meal as not ordered — Implementation Plan

## Overview

Roadmap S-01 (#247, US-09, FR-020). The user can mark a single meal, or a whole day, of a plan as not ordered and undo the mark. This works on "Next week", "This week" and `/history/<id>`, until the meal's rating window closes. A marked meal counts as no meal: it asks for no rating, gives no recency note, and doesn't keep its day from collapsing to "All rated". This brings in the "known nothing" slot state that S-02 (unknown unsaved plans) and S-03 (didn't eat) build on.

## Current State Analysis

- Every slot (`plan_id`, `meal_date`, `meal_type`) always has exactly one chosen option, `plan_meal_options.is_chosen` (`supabase/migrations/20261003120000_plan_choices.sql:13-19`). The partial unique index allows zero chosen rows, but `pick_default_choices` fills every slot without a chosen option, both on every delivery and on every late rating's re-pick (`20261008180000_rating_ordered_defaults.sql:44-97`, `20261010120000_warsaw_today_helper.sql` ingest and `rate_meal`). An empty slot is therefore not a usable "not ordered" state.
- Re-delivery of an upcoming week deletes and re-creates every `plan_meal_options` row but keeps the `weekly_plans` row and its id (`20261010120000_warsaw_today_helper.sql`, `ingest_weekly_plan`). A started week can't be re-sent (409 `week_started`).
- Choices lock on the plan's first day (`choose_plan_option`, `confirm_plan`). Ratings use the window `today − 7 <= meal_date <= today` (`rate_meal`). "Today" is always `private.warsaw_today()`, which `supabase/tests/warsaw_today.test.sql` enforces.
- `rate_meal` re-picks the user's unsaved, not-started plans that offer the rated meal after a rating or a clear. The loop is inline in its body.
- `get_plan_recency` counts chosen options of saved plans (`20261007120000_recency_saved_plans_only.sql`). `get_plan_ratings` and `pick_default_choices` read `meal_ratings`.
- UI: "This week" and `/history/<id>` render `WeekPlan.astro` → `MealSlot.astro` (server-rendered), with a `MealRating.tsx` island per chosen meal. `isDayFullyRated` (`src/lib/ratings.ts:46`) drives the "All rated" collapse. "Next week" is the `UpcomingWeekEditor.tsx` island with `usePlanChoices`.
- Plans are read with `PLAN_SELECT` in `src/lib/services/plans.ts:9`, which embeds options and their ratings. `groupPlanOptions` (`src/lib/plans.ts:66`) builds `PlanDay`/`PlanSlot` (`src/types.ts:88-103`).
- There is no nutrition summary in the code: FR-014/FR-015 are parked. FR-020's "left out of the nutrition summary" has nothing to apply to yet.
- `src/components/ui/` has no dialog component yet.

## Desired End State

- A marked slot is stored in its own table, separately from the choice. Undo brings back the dish that was chosen, and a re-send of an upcoming week keeps the marks.
- "Not ordered" for one meal and "Day not ordered" for a day are on all three plan views. On "This week" and in history they show while the meal's date is `>= today − 7`. A marked meal shows "Not ordered" and "Undo" instead of its faces. A fully marked day shows as one compact "Not ordered" line, with "Undo" while it can still change.
- Marking a rated meal, or a day with any rated meal, asks for confirmation first. It then deletes those ratings and re-picks the affected unsaved upcoming weeks, as clearing a rating does. Undo doesn't restore a rating.
- A mark never changes `saved_at`.
- Marked meals give no recency notes, can't be rated (409 `not_rateable`), and count as settled for "All rated".
- Verify with the pgTAP cut-off, rating and re-pick tests, the unit tests, the smoke steps, the e2e spec, and the manual checks below.

### Key Discoveries:

- Slot identity survives re-delivery only on the plan row, not on option rows (`ingest_weekly_plan` deletes the options), so marks key on `(plan_id, meal_date, meal_type)`.
- A marked slot never has a rating: marking deletes it and `rate_meal` refuses marked slots. So `get_plan_ratings`, `pick_default_choices` and "Last rated" need no filter of their own.
- Ratings only exist for `meal_date <= today`, which is always in a started week, so the deleted-rating re-pick never touches the marked meal's own plan.
- `exposed_surface.test.sql` and `rpc_contract.test.sql` enumerate every exposed table and function, so the new ones must be added there or those tests fail.

## What We're NOT Doing

- Treating never-saved started plans as unknown (S-02, #248), and the "Didn't eat" mark (S-03, #249).
- Marks setting or clearing `saved_at` (decided: a mark records only the order). No mark-triggered re-pick of the marked plan itself.
- Restoring a deleted rating on undo, or keeping ratings hidden under a mark.
- A separate stored day-level mark: a day mark is "every meal of the day" (decided). Undoing a day unmarks every meal, including ones marked singly before.
- Changing a chosen dish after the lock (out of scope per the frame), and mirroring provider deadlines (PRD Non-Goal).
- Nutrition summaries (parked FR-014/FR-015). The roadmap's parked entry already says to leave marked meals out when they're built.
- Cleaning up marks of a slot that a later re-send no longer offers. They are harmless: no slot shows them, and a re-send that brings the slot back brings the mark back.
- Updating the open "Next week" tab after a mark elsewhere deletes a rating and re-picks it. The tab shows the new picks on reload, as documented for late ratings.

## Implementation Approach

The database first, so pgTAP pins the cut-off and the rating rules before anything builds on them. Then the API and read path, then the UI, then the docs. All rules live in SQL `security definer` functions, as `choose_plan_option` and `rate_meal` do. The route only validates and maps errors. "Next week" updates in place because it already is an island. "This week" and history reload the page after a successful mark or undo. That avoids rewriting the server-rendered day cards in React, and it matches the existing "takes effect on reload" behaviour of the "All rated" collapse.

## Critical Implementation Details

- **State sequencing (re-pick after a deleted rating):** delete the ratings first, then call the re-pick helper for every distinct `provider_meal_id` whose rating was deleted. Re-check each candidate plan under its lock (unsaved, `week_start > today`), exactly as `rate_meal`'s loop does today. That loop moves into the shared helper unchanged, so `rate_meal`'s existing pgTAP (`rating_ordered_defaults.test.sql`) guards the extraction.
- **Locking:** `set_not_ordered` locks the `weekly_plans` row (`for update`) before checking the slot, as `choose_plan_option` does, so it serializes with a re-delivery of an upcoming week.

## Phase 1: Database — not-ordered marks and the rules around them

### Overview

A migration adds the marks table, the write function and the shared re-pick helper, and changes `rate_meal` and `get_plan_recency`. pgTAP pins it all.

### Changes Required:

#### 1. Migration

**File**: `supabase/migrations/20261219120000_not_ordered_marks.sql`

**Intent**: Store marks per slot, write them only through one checked function, and make ratings and recency treat a marked slot as no meal. The header comment states the rules, as the earlier migrations do.

**Contract**:

- Table `public.plan_not_ordered_slots (plan_id uuid references weekly_plans on delete cascade, user_id uuid not null, meal_date date, meal_type text, marked_at timestamptz default now(), primary key (plan_id, meal_date, meal_type))`. RLS on. One policy, `plan_not_ordered_slots_select_own_authenticated` (select, `authenticated`, `user_id = (select auth.uid())`). Insert, update, delete and truncate revoked from `anon` and `authenticated`.
- `public.set_not_ordered(p_plan_id uuid, p_meal_date date, p_meal_type text, p_not_ordered boolean) returns integer` (the number of slots now covered). `security definer`, `search_path = ''`, executable by `authenticated` only. A null `p_meal_type` means every slot of the day.
  - `not_found` (P0002): the plan doesn't exist, belongs to someone else, or has no option on that date (and meal type).
  - `mark_locked` (55000): `p_meal_date < private.warsaw_today() - 7`.
  - Marking upserts a row per slot and deletes `meal_ratings` of the chosen options in those slots. Then it re-picks via the helper for the deleted ratings' meals.
  - Unmarking deletes the rows. Neither direction touches `saved_at` or `is_chosen`.
- `private.repick_unsaved_upcoming(p_user_id uuid, p_provider text, p_provider_meal_ids text[])`: the re-pick loop moved out of `rate_meal`. It covers the user's unsaved plans of that provider with `week_start > private.warsaw_today()` that offer any of the meals, locked and re-checked, with chosen rows cleared and then `pick_default_choices`. No grants for `anon` or `authenticated`.
- `public.rate_meal`: same signature and privileges. It raises `not_rateable` when the option's slot has a mark, and its re-pick calls the helper.
- `public.get_plan_recency`: same signature. It adds a `not exists` on `plan_not_ordered_slots` for the history row `h`'s slot.

#### 2. pgTAP

**File**: `supabase/tests/not_ordered_marks.test.sql` (new); `supabase/tests/exposed_surface.test.sql`, `supabase/tests/rpc_contract.test.sql`, `supabase/tests/second_user_isolation.test.sql` (extend)

**Intent**: Pin the new rules with a fixed `private.warsaw_today()`, as `date_boundaries.test.sql` does.

**Contract**: the new file covers:

- Mark and unmark of one meal, and of a whole day: the row count, the return value, and that unmarking the day removes earlier single marks.
- The cut-off: `today − 7` is allowed, `today − 8` raises `mark_locked`, and future and upcoming days are allowed.
- `not_found` for someone else's plan, an unknown plan, and a date or meal type not in the plan.
- Marking a rated meal deletes the rating, and an unsaved upcoming plan offering that meal gets re-picked. A saved upcoming plan does not.
- `rate_meal` on a marked slot raises `not_rateable`.
- `get_plan_recency` ignores a marked chosen meal of a saved plan.
- `saved_at` doesn't change.
- A re-delivery of an upcoming week keeps the marks.
- Undo leaves the chosen dish in place.

The surface and contract files list the new table, function and helper with their grants. The isolation file checks that a second user can neither read nor mark another user's slots.

### Success Criteria:

#### Automated Verification:

- Migration applies on a fresh local stack: `npx supabase db reset`
- pgTAP passes, with full output saved to a log: `npx supabase test db`
- Migration replay passes: `npm run test:replay`

#### Manual Verification:

- In Studio, `plan_not_ordered_slots` shows RLS enabled with only the select policy

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase.

---

## Phase 2: API and read path

### Overview

Expose the write as a JSON route, load marks with every plan, and make grouping and "All rated" aware of them.

### Changes Required:

#### 1. Service

**File**: `src/lib/services/plans.ts`

**Intent**: Add `setNotOrdered`, calling the RPC through `withPgrst303Retry` and mapping errors to a typed write error, as `choosePlanOption` and `rateMeal` do. Embed marks in `PLAN_SELECT`.

**Contract**: `setNotOrdered(supabase, { planId, date, mealType | null, notOrdered }) → Promise<number>`. Error kinds are `not_found`, `mark_locked` and `failed`. `PLAN_SELECT` gains `plan_not_ordered_slots(meal_date, meal_type)`.

#### 2. Route

**File**: `src/pages/api/plans/not-ordered.ts`

**Intent**: A cookie-session JSON route with zod validation, using `readJsonRequest`. It doesn't use `handlePlanSave`, because a mark isn't a save and returns no `saved_at`.

**Contract**:

- `export const prerender = false` and `POST`. Body `{ planId: uuid, date: YYYY-MM-DD, mealType?: MealType, notOrdered: boolean }`.
- 200 `{ "not_ordered": boolean, "slots": number }`.
- Errors: 400 `invalid_request`, 401 `unauthorized`, 404 `not_found`, 409 `mark_locked`, 413 `payload_too_large` (over 4 KiB), 500 `save_failed` (reported as `plan_mark.write`), 503 `not_configured`.

#### 3. Types, grouping, "All rated"

**File**: `src/types.ts`, `src/lib/plans.ts`, `src/lib/ratings.ts`

**Intent**: Each slot knows whether it's marked, and a day counts as settled when every slot is rated or marked.

**Contract**:

- `WeeklyPlan` gains `plan_not_ordered_slots: { meal_date; meal_type }[]`.
- `PlanSlot` gains `notOrdered: boolean`. `groupPlanOptions` takes the marks (an optional argument, so the editor's existing call keeps working).
- `isDayFullyRated` treats a marked slot as rated. A new `isDayNotOrdered(day)` is true when every slot is marked.
- A helper `isMarkable(mealDate, today)` (`mealDate >= today − 7`) sits next to `isRateable`.

#### 4. Tests

**File**: `src/lib/plans.test.ts`, `src/lib/ratings.test.ts`, `src/lib/services/plans.test.ts`, `scripts/smoke.mjs`

**Intent**: Unit-test grouping with marks, `isDayFullyRated`/`isDayNotOrdered`/`isMarkable` boundaries, and the service's error mapping. Add smoke steps against a running server.

**Contract**: smoke steps:

- No session → 401, and a bad body → 400.
- Mark a chosen meal of the smoke user's current week → 200. Rating it then → 409 `not_rateable`. Undo → 200, and rating works again.
- A day older than the window → 409 `mark_locked`.
- Second user: marking the smoke user's plan → 404. Also add `plan_not_ordered_slots` to the second-user RLS read list.

### Success Criteria:

#### Automated Verification:

- Lint passes: `npm run lint`
- Unit tests pass: `npm test`
- Build passes: `npm run build`
- Smoke passes against a preview on port 4322: `npm run smoke`

#### Manual Verification:

- `curl` the route without a cookie and see 401 `unauthorized`

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase.

---

## Phase 3: UI — mark and undo on every plan view

### Overview

Add the controls to "This week", `/history/<id>` and "Next week", with a confirmation when ratings would be deleted.

**Addendum (decided in manual testing, shipped in 41c0228).** The Changes Required below are the original plan; what shipped differs as follows:

- Controls: one horizontal "…" menu per day (`DayNotOrderedMenu.tsx` on server-rendered views, `NotOrderedMenu.tsx` shared with the editor) listing "Day not ordered" and "<Meal> not ordered" for each unmarked meal, instead of "Not ordered" / "Day not ordered" text buttons. "Undo" stays a visible button (`NotOrderedUndo.tsx`) on a marked meal and on a fully marked day. `NotOrderedToggle.tsx` doesn't exist.
- A marked meal shows only its meal type, "Not ordered" and "Undo": no dish name.
- The confirmation follows ratings saved since the page loaded: props are `optionIds` / `ratedOptionIds`, not `hasRating`, and `useRatedOptions.ts` listens for the `mo:meal-rated` event that `useMealRating` sends.
- The dashboard keeps the open tab in `?tab=current|upcoming` (read by the server through `openPlanTab`, updated by `PlanTabs` with `history.replaceState`), so the reload after a mark stays on "This week".
- The "Next week" editor also collapses a fully marked day to the compact "Not ordered" card.
- The stock alert-dialog's `bg-black/50` overlay is kept: stock `src/components/ui/` files stay unmodified.

### Changes Required:

#### 1. Confirmation dialog component

**File**: `src/components/ui/alert-dialog.tsx`

**Intent**: Add the shadcn `alert-dialog` (`npx shadcn add alert-dialog`). It's used only from React islands, so `asChild` is allowed there.

**Contract**: the stock shadcn component, styled with tokens, unmodified.

#### 2. Mark island for server-rendered views

**File**: `src/components/plan/NotOrderedToggle.tsx`, `src/components/hooks/useNotOrdered.ts`

**Intent**: A small button that posts to `/api/plans/not-ordered` and reloads the page on success. When the target meal or day has a rating, it first opens the dialog ("Mark as not ordered? Its rating will be deleted."). On failure it shows the error inline, as `MealRating` does (409 `mark_locked` → "This day can no longer be changed").

**Contract**: props are `{ planId, date, mealType | null, notOrdered, hasRating, label }`. The button uses a shadcn `Button` variant (`outline`/`ghost`, `size="sm"`).

#### 3. "This week" and history

**File**: `src/components/plan/WeekPlan.astro`, `src/components/plan/MealSlot.astro`, `src/pages/history/[id].astro`, `src/pages/dashboard.astro`

**Intent**:

- A marked meal shows its meal type and "Not ordered" with an "Undo" toggle, and no faces, rating note or recency note. Its dish name stays in muted text so the user sees what undo restores.
- An unmarked meal, while `isMarkable`, gets a "Not ordered" toggle next to its rating.
- Each day header, while markable, gets "Day not ordered".
- A day where `isDayNotOrdered` holds renders as one compact card: the day, "Not ordered", and "Undo" while markable.
- The "All rated" collapse uses the updated `isDayFullyRated`.
- `WeekPlan` needs `plan.id` passed down for the toggles.

**Contract**: `WeekPlan` props stay as they are; it reads `plan.plan_not_ordered_slots` through `groupPlanOptions`.

#### 4. "Next week" editor

**File**: `src/components/plan/UpcomingWeekEditor.tsx`, `src/components/hooks/usePlanChoices.ts`, `src/pages/dashboard.astro`

**Intent**:

- A marked slot shows "Not ordered" and "Undo" in place of its radio options. Each slot gets a "Not ordered" control and each day a "Day not ordered" control.
- State updates in place from the 200 response (no reload). Pending and error states follow the existing swap handling.
- The status line ("Not saved yet" / "Saved …") is unaffected by marks.
- There's no rating confirmation, because upcoming meals can't have ratings.

**Contract**: `EditorSlot` gains `notOrdered: boolean`. The dashboard passes the marks into the editor's grouping.

#### 5. E2E

**File**: `tests/e2e/not-ordered.spec.ts`

**Intent**: A browser-level check of the main path on "This week": mark a rated meal, confirm the dialog, and after the reload see "Not ordered" with no faces. Then undo and see the faces with no rating. Also mark the remaining meals of a day and see it collapse.

**Contract**: follows `tests/e2e/rated-days.spec.ts` setup and seeding.

### Success Criteria:

#### Automated Verification:

- Lint passes: `npm run lint`
- Unit tests pass: `npm test`
- E2E passes, including the new spec: `npm run test:e2e`

#### Manual Verification:

- On a phone-width screen, "This week": mark one meal, mark a whole day, undo both; controls fit and read clearly in light and dark mode
- Marking a rated meal shows the confirmation; cancelling it changes nothing
- "Next week": marking and undoing a slot and a day update in place, and the status line stays "Not saved yet" on an unsaved plan
- `/history/<id>` of last week: a day within the window is markable, an older one shows no controls

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase.

---

## Phase 4: Docs

### Overview

Bring the reference docs and the PRD in line with the shipped behaviour.

### Changes Required:

#### 1. API doc

**File**: `docs/api.md`

**Intent**: Add a "Not ordered" section covering the controls on each page, the cut-off, rating deletion with confirmation, no effect on "Saved", and re-sends keeping marks. Add the route table and responses. Update Ratings ("only the chosen meal of a slot not marked not ordered", and "All rated" counts marked meals) and Recency notes (marked meals give none). Update the "This week" row (no longer read-only: marks).

**Contract**: sections Pages table, Ratings, Recency notes, and a new `## Not ordered`.

#### 2. PRD

**File**: `context/foundation/prd.md`

**Intent**: Answer Open Question 4 (the cut-off is the rating window, `meal_date >= today − 7`, and future days are always markable). Put the rule into US-09's acceptance criteria, FR-020 and the Business Logic date rules. Record that a mark deletes the meal's rating after confirmation and never saves the plan.

**Contract**: US-09, FR-020, Business Logic, and Open Questions §4 ("Answered (date): …").

#### 3. Dev walkthrough

**File**: `docs/dev-walkthrough.md`

**Intent**: Add one step: mark a meal and a day as not ordered and undo.

**Contract**: a new numbered step after ratings.

### Success Criteria:

#### Automated Verification:

- Prettier check passes on docs: `npx prettier --check docs context/foundation/prd.md`

#### Manual Verification:

- `docs/api.md` describes every response of `POST /api/plans/not-ordered` and matches the route's code

---

## Testing Strategy

### Unit Tests:

- `groupPlanOptions` with marks: the `notOrdered` flag is per slot, and marks of other dates or meal types are ignored.
- `isDayFullyRated`: a mix of rated and marked slots counts as settled; an unrated, unmarked slot doesn't.
- `isDayNotOrdered`: all slots marked vs. some.
- `isMarkable`: `today − 7` true, `today − 8` false, future true.
- `setNotOrdered` error mapping: P0002 → `not_found`, 55000 `mark_locked` → `mark_locked`, other errors → `failed`.

### Integration Tests:

- pgTAP (Phase 1) for every SQL rule, the smoke (Phase 2) for the route over HTTP and the RLS isolation, and the e2e (Phase 3) for the confirmation and reload path.

### Manual Testing Steps:

1. Deliver a current week and an upcoming week locally (dev walkthrough), rate a meal on "This week".
2. Mark that meal not ordered, confirm, and check that the faces are gone. On "Next week" a slot offering that meal is re-picked after a reload, if that week is unsaved.
3. Mark a whole day, see the compact "Not ordered" card, undo, and see every meal back with its original dish.
4. On "Next week", mark a day and check that the status line doesn't change and the marks survive a re-delivery (dev walkthrough re-send).

## Performance Considerations

None of note: 2–4 users. The recency `not exists` uses the marks table's primary key `(plan_id, meal_date, meal_type)`.

## Migration Notes

The migration is additive (a new table and functions, two functions redefined with the same signatures), so no backfill is needed. Per `docs/deployment.md`, apply it to production after CI is green and before merging. Old pages calling `rate_meal` keep working.

## References

- Frame: `context/changes/no-order-day/frame.md`
- PRD: `context/foundation/prd.md` (US-09, FR-020, Open Question 4); Roadmap: `context/foundation/roadmap.md` S-01
- Issue: #247; phase sub-issues: Phase 1 #250, Phase 2 #251, Phase 3 #252, Phase 4 #253
- Similar implementation: `supabase/migrations/20261010120000_warsaw_today_helper.sql` (`rate_meal`, `choose_plan_option`), `src/pages/api/ratings.ts`, `src/components/plan/MealRating.tsx`, `tests/e2e/rated-days.spec.ts`

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Database — not-ordered marks and the rules around them

#### Automated

- [x] 1.1 Migration applies on a fresh local stack: `npx supabase db reset` — 7187807
- [x] 1.2 pgTAP passes, with full output saved to a log: `npx supabase test db` — 7187807
- [x] 1.3 Migration replay passes: `npm run test:replay` — 7187807

#### Manual

- [x] 1.4 In Studio, `plan_not_ordered_slots` shows RLS enabled with only the select policy — 7187807

### Phase 2: API and read path

#### Automated

- [x] 2.1 Lint passes: `npm run lint` — f245137
- [x] 2.2 Unit tests pass: `npm test` — f245137
- [x] 2.3 Build passes: `npm run build` — f245137
- [x] 2.4 Smoke passes against a preview on port 4322: `npm run smoke` — f245137

#### Manual

- [x] 2.5 `curl` the route without a cookie and see 401 `unauthorized` — f245137

### Phase 3: UI — mark and undo on every plan view

#### Automated

- [x] 3.1 Lint passes: `npm run lint` — 41c0228
- [x] 3.2 Unit tests pass: `npm test` — 41c0228
- [x] 3.3 E2E passes, including the new spec: `npm run test:e2e` — 41c0228

#### Manual

- [x] 3.4 On a phone-width screen, "This week": mark one meal, mark a whole day, undo both; controls fit and read clearly in light and dark mode — 41c0228
- [x] 3.5 Marking a rated meal shows the confirmation; cancelling it changes nothing — 41c0228
- [x] 3.6 "Next week": marking and undoing a slot and a day update in place, and the status line stays "Not saved yet" on an unsaved plan — 41c0228
- [x] 3.7 `/history/<id>` of last week: a day within the window is markable, an older one shows no controls — 41c0228

### Phase 4: Docs

#### Automated

- [x] 4.1 Prettier check passes on docs: `npx prettier --check docs context/foundation/prd.md` — 533d435

#### Manual

- [x] 4.2 `docs/api.md` describes every response of `POST /api/plans/not-ordered` and matches the route's code — 533d435
