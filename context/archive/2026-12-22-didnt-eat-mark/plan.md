# "Didn't eat" mark Implementation Plan

## Overview

Roadmap S-03 (#249, FR-013, US-08). A chosen meal the user didn't have (given away, spoiled) can be marked "Didn't eat", as a sixth choice next to the five rating faces. The mark follows the rating rules, settles the meal's day, and is not a rating: "Last rated", the suggested picks and the "Next week" order keep using the meal's latest real rating. Recency notes skip a not-eaten meal.

## Current State Analysis

- `rate_meal` (latest definition `supabase/migrations/20261221120000_unknown_unsaved_plans.sql`) already checks everything the mark needs: owner, saved plan, chosen option, slot not marked not ordered, `today - 7 <= meal_date <= today`. It locks the plan row `for share`, and re-picks unsaved upcoming weeks through `private.repick_unsaved_upcoming`.
- `meal_ratings` has one row per option (`option_id` is the primary key) with `rating smallint not null check (between 1 and 5)` (`20261008120000_meal_ratings.sql`).
- Two functions read ratings as history: `get_plan_ratings` (`20261008120000_meal_ratings.sql`) and the ratings CTE of `pick_default_choices` (`20261008180000_rating_ordered_defaults.sql`). Both take the latest rated day, so an unfiltered not-eaten row would hide an earlier real rating.
- `get_plan_recency` (latest `20261219120000_not_ordered_marks.sql`) skips never-saved plans and slots marked not ordered.
- `set_not_ordered` deletes every `meal_ratings` row of the marked slots, so it removes a not-eaten row too, unchanged.
- App: `PLAN_SELECT` embeds `meal_ratings(rating)` (`src/lib/services/plans.ts:10`). `isDayFullyRated` treats any row as settled (`src/lib/ratings.ts:60`). `dayRatedOptionIds` treats any row as a rating that needs the confirmation (`src/components/plan/WeekPlan.astro:45`). `useMealRating` and `MealRating.tsx` hold the faces' state; `useRatedOptions` tells the not-ordered menu which meals are rated.

## Desired End State

On "This week" and `/history/<id>`, a rateable meal shows the five faces, a thin divider and a crossed-cutlery icon button, "Didn't eat". Tapping it replaces any rating without asking, presses the icon, and changes the visible "How was it?" to "Didn't eat". Tapping it again clears it; tapping a face replaces it. Outside the window the meal shows a read-only "Didn't eat". On "This week", a settled day with no rated meal and at least one not-eaten meal collapses as "Not eaten"; a settled day with a rated meal still reads "All rated".

Example: a meal eaten on 5 October, planned but not eaten on 12 October, and offered on 19 October shows "In your plan 14 days earlier". "Last rated" shows the rating of 5 October.

### Key Discoveries:

- One row per option makes a rating and the mark mutually exclusive without extra code, if the mark lives in `meal_ratings`.
- Migrations are pushed before the code merges, and `rpc_contract.test.sql` pins `rate_meal(uuid, smallint)` and `get_plan_ratings`, so both keep their signatures. The mark gets its own function.
- The deployed Worker reads only `meal_ratings(rating)` and never writes the new state, so the migration is safe before the merge.
- `exposed_surface.test.sql` requires a reviewed row for each new callable function, and a matching case in `second_user_isolation.test.sql` for each definer function.

## What We're NOT Doing

- No detection of what was eaten: the user records it.
- No mark on future meals, options that aren't chosen, meals marked not ordered, or never-saved started weeks. Same rules as ratings.
- No recency note naming both dates or "not eaten", and no count of how often a meal is on the menu.
- No confirmation when the mark replaces a rating, or when a not-ordered mark removes "Didn't eat". Undoing the not-ordered mark doesn't restore "Didn't eat".
- No item in the day's "…" menu, and no marking a whole day as not eaten.
- No "2 rated, 1 not eaten" day line.
- No new table and no change to `set_not_ordered`, `confirm_plan`, `choose_plan_option` or `ingest_weekly_plan`.

## Implementation Approach

Extend `meal_ratings` with an explicit `not_eaten` flag instead of a magic rating value or a second table. A check constraint makes a row either a rating or a mark. The readers of real ratings skip marks. The rateable checks move into one private helper used by both `rate_meal` and the new `mark_not_eaten`, so the two can't drift apart. In the app, one value (`1`-`5`, `"not_eaten"` or `null`) goes through the existing route, hook and island.

## Phase 1: Database

### Overview

Store the mark, add its write path, and make the rating and recency readers skip it.

### Changes Required:

#### 1. Migration

**File**: `supabase/migrations/<YYYYMMDDHHmmss>_not_eaten_mark.sql`

**Intent**: Add the not-eaten state and its rules, with a header comment that states the rules and cites this plan, as the earlier migrations do.

**Contract**:

- `meal_ratings`: `rating` becomes nullable; new `not_eaten boolean not null default false`; new named check `(rating is null) = not_eaten`. The 1-5 check, RLS, policy and grants stay. For a mark, `rated_at` is when it was marked.
- New private helper with the shared checks and the `for share` lock on the plan row. It raises `not_found` (P0002) and `not_rateable` (55000) exactly as `rate_meal` does now, and returns the user id, provider and `provider_meal_id`. EXECUTE is revoked from `public, anon, authenticated`.
- `rate_meal(uuid, smallint)`: same signature, privileges, results and errors. It uses the helper; its upsert also sets `not_eaten = false`; a null rating deletes the row, whether it is a rating or a mark.
- New `public.mark_not_eaten(p_option_id uuid) returns void`, security definer, `search_path = ''`, EXECUTE for `authenticated` only. It upserts `rating = null, not_eaten = true, rated_at = now()`, then calls `private.repick_unsaved_upcoming`, as a replaced rating changes the suggested picks. Clearing goes through `rate_meal` with null.
- `get_plan_ratings` and `pick_default_choices`: same signatures and privileges; the join on `meal_ratings` skips rows with `not_eaten`.
- `get_plan_recency`: same signature; a history meal with a `not_eaten` row gives no note, next to the existing not-ordered condition.

#### 2. pgTAP for the mark

**File**: `supabase/tests/not_eaten_mark.test.sql`

**Intent**: Pin the rules, with today pinned as in `unknown_unsaved_plans.test.sql`.

**Contract**: Cases:

- Marking stores a mark; marking a rated meal replaces the rating; rating a marked meal replaces the mark; `rate_meal` with null clears it; marking twice is fine.
- Boundaries: `meal_date` at today and today - 7 pass; tomorrow and today - 8 raise `not_rateable`.
- `not_rateable` for an option not chosen, a never-saved started plan and a slot marked not ordered; `not_found` for a missing option.
- Rated 5, later not eaten: `get_plan_ratings` still returns 5, and the unsaved upcoming week still picks the meal first. Marking the only rated occurrence removes the rating and re-picks.
- The example above: eaten on day -14, not eaten on day -7, offered on day 0 gives day -14 as `last_planned_on`; with only the not-eaten occurrence there is no row.
- `set_not_ordered` deletes the mark.
- The check constraint refuses a row with both states and a row with neither.

#### 3. Contract, surface and isolation tests

**File**: `supabase/tests/rpc_contract.test.sql`, `exposed_surface.test.sql`, `second_user_isolation.test.sql`

**Intent**: Register the new function and column with the suites that pin them.

**Contract**: `rpc_contract`: arguments, result and grants of `mark_not_eaten`, and `meal_ratings.not_eaten` as a column the Worker reads. `exposed_surface`: a definer row for `mark_not_eaten`; comments name the new private helper. `second_user_isolation`: user B marking A's meal gets `not_found`, and A's rows stay unchanged.

### Success Criteria:

#### Automated Verification:

- Migration applies to the local stack without a reset: `npx supabase migration up`
- Database tests pass: `npx supabase test db` (full output saved to a log, per lessons.md)
- Type check and unit tests pass: `npx astro check` and `npm test`
- CI: migration replay passes on the PR

#### Manual Verification:

- The migration's redefined functions differ from their latest definitions only as this plan says

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human before proceeding to the next phase. Phase blocks use plain bullets; the checkboxes live in `## Progress`.

---

## Phase 2: API and page logic

### Overview

The route accepts the mark, plans load it, and the day rules know it. Nothing new shows on the pages yet.

### Changes Required:

#### 1. Types and plan read

**File**: `src/types.ts`, `src/lib/services/plans.ts`

**Intent**: Load the flag with each option.

**Contract**: `PlanMealOption.meal_ratings` becomes `{ rating: number | null; not_eaten: boolean } | null`; `PLAN_SELECT` embeds `meal_ratings(rating, not_eaten)`.

#### 2. Rating helpers

**File**: `src/lib/ratings.ts`

**Intent**: One name for "a rating or the mark", and the new day rule.

**Contract**: Export `NOT_EATEN = "not_eaten"`, its label "Didn't eat", and a type for a stored value (`RatingValue | "not_eaten"`), plus a helper that reads that value from an option's `meal_ratings` (`null` when there is no row). `isDayFullyRated` keeps its result and its comment covers marks. New `isDayNotEaten(day)`: every slot is not eaten or marked not ordered, and at least one is not eaten.

#### 3. Service and route

**File**: `src/lib/services/ratings.ts`, `src/pages/api/ratings.ts`

**Intent**: `POST /api/ratings` stores the mark through the same request.

**Contract**: The body's `rating` accepts `1`-`5`, `null` or `"not_eaten"`; 200 returns the stored value in the same field, e.g. `{"rating":"not_eaten"}`. A new service function calls `mark_not_eaten` with the same PGRST303 retry and `RatingWriteError` mapping as `rateMeal`. Status codes and error bodies are unchanged.

#### 4. Not-ordered confirmation

**File**: `src/components/plan/WeekPlan.astro`

**Intent**: Only a real rating asks before a not-ordered mark deletes it.

**Contract**: `dayRatedOptionIds` keeps only options with a non-null `rating`.

#### 5. Unit tests and smoke

**File**: `src/lib/ratings.test.ts`, `src/lib/services/ratings.test.ts`, `src/lib/services/plans.test.ts` (if it pins the select), `scripts/smoke.mjs`

**Intent**: Cover the helpers, the service mapping and the flow over HTTP.

**Contract**:

- Unit, `isDayNotEaten` and `isDayFullyRated`: all not eaten; not eaten plus not ordered; not eaten plus rated (settled, but not "Not eaten"); not eaten plus unrated (not settled); all not ordered; no slots.
- Smoke, between "dashboard shows the rating cleared" and "meal is rated again" (`scripts/smoke.mjs:1275-1282`): marking answers 200 `not_eaten`; "Next week" then shows neither "Last rated" nor "In your plan" on that meal (check first that the current week is its only saved earlier occurrence); an unknown string in `rating` answers 400. "Meal is rated again" then proves a rating replaces the mark.
- Smoke isolation: the second user marking the smoke user's meal gets 404 from the route, and P0002 `not_found` from the RPC.

### Success Criteria:

#### Automated Verification:

- Type check and unit tests pass: `npx astro check` and `npm test`
- CI: `npm run smoke` passes on the PR

#### Manual Verification:

- With `npm run dev`, a signed-in `POST /api/ratings` with `"not_eaten"` on a meal of a saved current week answers 200, and a reload keeps its day settled

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human before proceeding to the next phase.

---

## Phase 3: UI

### Overview

The control, the read-only note, the "Not eaten" day line and a browser test.

### Changes Required:

#### 1. Rating hook

**File**: `src/components/hooks/useMealRating.ts`

**Intent**: The hook's value can also be "not eaten", with the same optimistic update, revert, lock and single request in flight.

**Contract**: `rate` and the initial value take a `RatingValue` or `"not_eaten"`; tapping the pressed choice clears it. `announceRating` reports only real ratings: "not eaten" counts as not rated. While a save that replaces a rating is in flight or its outcome is unknown, the meal still counts as rated, as today.

#### 2. Control

**File**: `src/components/plan/MealRating.tsx`

**Intent**: Add the sixth toggle, visibly apart from the scale.

**Contract**: After the faces, a thin vertical divider (`bg-border`, hidden from screen readers) and an icon button with lucide `UtensilsCrossed`, `aria-label` and `title` "Didn't eat". It has the faces' size, variants, `aria-pressed`, pending and locked behaviour. While pressed, the visible "How was it?" reads "Didn't eat"; the group's accessible name stays "How was it? <meal>", which the e2e specs use. Colours come only from Button variants and tokens. The row may wrap below the prompt on a phone, but the six buttons stay on one line at 360 px.

#### 3. Read-only note and day line

**File**: `src/components/plan/MealSlot.astro`, `src/components/plan/WeekPlan.astro`

**Intent**: Show the mark where ratings are read-only, and label the collapsed day honestly.

**Contract**: `MealSlot` passes the stored value to `MealRating`; outside the window a marked meal shows "Didn't eat" in the style of `RatingNote`. In `WeekPlan`, the collapsed day reads "Not eaten" (plain text, like "Not recorded") when `isDayNotEaten`; otherwise it is unchanged.

#### 4. Browser test

**File**: `tests/e2e/not-eaten.spec.ts`

**Intent**: Prove the control and the day line in a browser, one new user per run, as in `rated-days.spec.ts`.

**Contract**: On a saved "This week": rate Monday's first meal, then tap "Didn't eat" on it (the face is released, the icon pressed, the text changes); mark the second meal too; after a reload Monday is one closed "Not eaten" line. Open it and tap a face on one meal; after a reload the line reads "All rated". Marking the not-eaten meal as not ordered shows no dialog. The rules stay in pgTAP and smoke.

### Success Criteria:

#### Automated Verification:

- Type check and unit tests pass: `npx astro check` and `npm test`
- CI: `npm run test:e2e` passes on the PR

#### Manual Verification:

- The icon and divider look right and read as "didn't eat", not as a rating, in light and dark mode
- At 360 px and 390 px wide, the six buttons stay on one line and nothing overflows
- Setting, changing and clearing the mark works by touch and by keyboard, and a face replaces it
- "This week" shows "Not eaten" and "All rated" as specified; a marked meal older than 7 days in `/history/<id>` shows a read-only "Didn't eat"

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human before proceeding to the next phase.

---

## Phase 4: Docs

### Overview

Reference docs describe the mark, and the PRD records the recency decision.

### Changes Required:

#### 1. Reference docs

**File**: `docs/api.md`, `docs/dev-walkthrough.md`, `docs/testing.md`

**Intent**: Describe the current behaviour.

**Contract**: `docs/api.md`: "Ratings" (the mark, its rules, the "Not eaten" day line, the request and response, `mark_not_eaten`), "Recency notes" (not-eaten meals give none), "Not ordered" (a mark removes "Didn't eat" without asking). Walkthrough: a short step after rating a meal. Testing: the smoke's rating coverage, the new e2e spec and the spec count.

#### 2. PRD

**File**: `context/foundation/prd.md`

**Intent**: Record the decided behaviour and the narrowed Non-Goal.

**Contract**: Dated updates to FR-008 (no annotation from a not-eaten meal) and FR-013 (the mark, its rules, not a rating); an acceptance criterion in US-08. FR-020: only a real rating asks for confirmation. The Non-Goal keeps "no detection", drops "stays parked", and states the exception: history tracks planned choices, except that a meal the user marks not eaten gives no recency note.

### Success Criteria:

#### Automated Verification:

- Prettier leaves the docs unchanged: `npx prettier --check docs context/foundation/prd.md`

#### Manual Verification:

- `docs/api.md` matches the behaviour seen in Phase 3's manual check

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human before opening the PR.

---

## Testing Strategy

### Unit Tests:

- Day rules for each mix of not eaten, rated, unrated and not ordered; service error mapping for `mark_not_eaten`.

### Integration Tests:

- pgTAP: write rules and boundaries, exclusivity, and the readers skipping marks.
- Smoke: the mark over HTTP and its effect on "Next week"; another user's meal refused.
- e2e: the control and the day line.

### Manual Testing Steps:

1. Follow the dev walkthrough to a saved "This week" with a rateable meal.
2. Rate a meal, tap "Didn't eat", then a face, then "Didn't eat" twice; reload after each step.
3. Mark every meal of a day not eaten and reload; check the collapsed line.
4. Mark a not-eaten meal as not ordered; expect no dialog.
5. Check a phone width, dark mode and keyboard use.

## Performance Considerations

None: one more column in an existing embed, and one primary-key lookup per history row in `get_plan_recency`.

## Migration Notes

No data changes: existing rows get `not_eaten = false` and satisfy the new constraint. Push the migration after the PR's CI is green and before merging (`docs/deployment.md`). The code can be rolled back without reverting the migration: the old Worker shows a not-eaten meal's faces as unrated, but counts it as rated in the day rules (a day of marked meals reads "All rated", and marking one not ordered asks for confirmation).

## References

- Roadmap: `context/foundation/roadmap.md` § S-03
- Similar implementation: `context/archive/2026-12-18-no-order-day/plan.md`, `context/archive/2026-12-21-unknown-unsaved-plans/plan.md`
- Latest function definitions: `supabase/migrations/20261221120000_unknown_unsaved_plans.sql` (`rate_meal`), `20261219120000_not_ordered_marks.sql` (`get_plan_recency`, re-pick), `20261008180000_rating_ordered_defaults.sql` (`pick_default_choices`), `20261008120000_meal_ratings.sql` (`get_plan_ratings`)
- Issue: #249; phase sub-issues: #267 (Phase 1), #268 (Phase 2), #269 (Phase 3), #270 (Phase 4)

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Database

#### Automated

- [x] 1.1 Migration applies to the local stack without a reset: `npx supabase migration up` — a903dc7
- [x] 1.2 Database tests pass: `npx supabase test db` (full output saved to a log, per lessons.md) — a903dc7
- [x] 1.3 Type check and unit tests pass: `npx astro check` and `npm test` — a903dc7
- [x] 1.4 CI: migration replay passes on the PR — afdea9f

#### Manual

- [x] 1.5 The migration's redefined functions differ from their latest definitions only as this plan says — a903dc7

### Phase 2: API and page logic

#### Automated

- [x] 2.1 Type check and unit tests pass: `npx astro check` and `npm test` — 3a7bf88
- [x] 2.2 CI: `npm run smoke` passes on the PR — afdea9f

#### Manual

- [x] 2.3 With `npm run dev`, a signed-in `POST /api/ratings` with `"not_eaten"` on a meal of a saved current week answers 200, and a reload keeps its day settled — 3a7bf88

### Phase 3: UI

#### Automated

- [x] 3.1 Type check and unit tests pass: `npx astro check` and `npm test` — 4052bfd
- [x] 3.2 CI: `npm run test:e2e` passes on the PR — afdea9f

#### Manual

- [x] 3.3 The icon and divider look right and read as "didn't eat", not as a rating, in light and dark mode — 4052bfd
- [x] 3.4 At 360 px and 390 px wide, the six buttons stay on one line and nothing overflows — 4052bfd
- [x] 3.5 Setting, changing and clearing the mark works by touch and by keyboard, and a face replaces it — 4052bfd
- [x] 3.6 "This week" shows "Not eaten" and "All rated" as specified; a marked meal older than 7 days in `/history/<id>` shows a read-only "Didn't eat" — 4052bfd

### Phase 4: Docs

#### Automated

- [x] 4.1 Prettier leaves the docs unchanged: `npx prettier --check docs context/foundation/prd.md` — afdea9f

#### Manual

- [x] 4.2 `docs/api.md` matches the behaviour seen in Phase 3's manual check — afdea9f
