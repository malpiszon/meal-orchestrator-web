# Never-saved started plans show unknown meals Implementation Plan

## Overview

Roadmap S-02 (#248, FR-021, answers PRD Open Question 5). A plan whose week has started (`week_start <= today`, Europe/Warsaw) and that was never saved (`saved_at is null`) is **unknown**: mo-web doesn't know what was ordered, so it stops treating the suggested picks as the user's choices. Its meals show the suggested pick dimmed as "Suggested, not recorded", can't be rated, and count as settled for "All rated"; not-ordered marks keep working. Ratings already stored on such weeks (2 in production) are deleted once, and the affected users' unsaved upcoming weeks re-picked.

## Current State Analysis

The no-order-day frame (`context/archive/2026-12-18-no-order-day/frame.md`) settled the framing: a slot is a known meal, known nothing (not ordered, S-01) or unknown; never-saved weeks were mostly ordered, so they are unknown, not "not ordered". Recency notes already honour this; nothing else does.

- A started week can never be saved: `choose_plan_option` and `confirm_plan` raise `plan_locked` once `week_start <= today` (`supabase/migrations/20261010120000_warsaw_today_helper.sql:80-82,138-140`). So an unknown week is an upcoming week nobody saved by Sunday, or a week first delivered after it started (`ingest_weekly_plan`, same file `:213-220`). The state can be derived; no column is needed.
- `rate_meal` (`supabase/migrations/20261219120000_not_ordered_marks.sql:207`) checks the chosen option, the window and the not-ordered mark, not `saved_at` (`:237-246`).
- Ratings feed other weeks regardless of `saved_at`: `get_plan_ratings` (`20261008120000_meal_ratings.sql:95-116`, deliberately: "a rated meal was had"), the ratings CTE of `pick_default_choices` (`20261008180000_rating_ordered_defaults.sql:55-74`) and the re-pick after a rating (`private.repick_unsaved_upcoming`, `20261219120000_not_ordered_marks.sql:53`). Only `get_plan_recency` filters on `saved_at` (`:292`).
- Pages: no started-plan rendering reads `saved_at`. `groupPlanOptions` (`src/lib/plans.ts:82-140`) treats `is_chosen` as the user's choice; `WeekPlan.astro:23` groups without a saved flag; `MealSlot.astro:33-39,85` shows faces whenever `isRateable` (date-only, `src/lib/ratings.ts:37`); `isDayFullyRated` (`src/lib/ratings.ts:57`) drives the "All rated" collapse (`WeekPlan.astro:72`). `/history/<id>` labels the week "Not saved: suggested picks" (`formatPlanSavedStatus`, `src/lib/plans.ts:229`); "This week" shows no saved status (`dashboard.astro:138`).
- Production (read-only check, 2026-12-21): 10 of 24 plans are never-saved started weeks, all in one account; 2 of 211 ratings sit on them (one day, 21 days ago, 4/5 and 5/5, both on the chosen option); no not-ordered marks on them.
- No nutrition summary is rendered anywhere (FR-014 parked; `dashboard.astro:75`), so that part of Open Question 5 has nothing to change.
- Tests lean on the current behaviour: the smoke's current week is delivered late and never saved and is rated (`scripts/smoke.mjs:462-480`, rating steps from ~1124); all three Playwright rating specs rate such a week (`tests/e2e/critical-journey.spec.ts`, `rated-days.spec.ts`, `not-ordered.spec.ts`); pgTAP fixtures in `meal_ratings`, `rating_ordered_defaults`, `date_boundaries` (group B), `second_user_isolation` rate unsaved started plans.

## Desired End State

On "This week" and `/history/<id>`, a never-saved started week shows each meal not marked not ordered as its suggested pick, dimmed, with "Suggested, not recorded" and no rating faces. "This week" says the week wasn't saved; its days open collapsed as "Not recorded" (or "Not ordered" when every meal is marked). The "…" not-ordered menu works as on any week, and undo returns a meal to "Suggested, not recorded". `POST /api/ratings` on such a meal answers 409 `not_rateable`. No rating exists on any never-saved started week, so none feeds "Last rated" or suggested picks. Saved weeks behave exactly as today.

Verify: pgTAP, unit, smoke and e2e cover both the unknown and the saved started week; the production count query returns 0 ratings on never-saved started weeks after the migration push.

### Key Discoveries:

- One SQL guard suffices: ratings need `meal_date <= today`, which already implies the week has started, so `rate_meal` only needs `saved_at is null → not_rateable` (`20261219120000_not_ordered_marks.sql:237`).
- With the one-off delete, unknown weeks hold no ratings, so `get_plan_ratings`, `pick_default_choices`, "Last rated" and the not-ordered confirmation dialog need no change, the same argument S-01 used for marked slots (`20261219120000_not_ordered_marks.sql:16-18`).
- `private.repick_unsaved_upcoming(user, provider, provider_meal_ids[])` (`20261219120000_not_ordered_marks.sql:53`) is the existing re-pick after a removed rating; the migration reuses it per (user, provider).
- Smoke and e2e already hold the service-role key (`scripts/smoke.mjs:298,571`, `tests/e2e/support/users.ts:18`); the post-deploy smoke against production only checks four basic routes (`docs/testing.md:148`), so a fixture that sets `saved_at` never touches production data.

## What We're NOT Doing

- No "I had this" action to record what was eaten on an unknown week (declined; it would be a write path on a locked week, close to the out-of-scope mid-week dish change).
- No rating of unknown meals, and no "rated slot counts as known" exception (old ratings are deleted instead).
- No change to recency notes (already ignore never-saved plans), to the "Next week" editor, or to how a plan gets saved.
- No change to the history list badge ("Saved" / "Not saved") or to the `/history/<id>` status label ("Not saved: suggested picks"), which stay accurate.
- No nutrition summary work (FR-014/015 parked).
- No new column or stored "unknown" state.

## Implementation Approach

The unknown state is derived from `saved_at` and `week_start` in both layers: the database enforces it where a write could contradict it (`rate_meal`), the pages compute it with one pure helper and pass it into the existing slot grouping. A migration redefines `rate_meal` and cleans up the existing ratings once. Test fixtures that need a rateable current week save it through the service-role key, modelling "saved before it started"; each suite also gains checks for the unknown week itself.

## Critical Implementation Details

- **Deploy order:** the migration is pushed before merge, so for a while the old Worker shows faces on unknown weeks while `rate_meal` answers 409. Check that `MealRating`'s 409 handling shows a sensible message rather than failing silently; no code change is planned unless it doesn't.
- **Smoke ordering:** the smoke's "no recency notes while no earlier plan is saved" step (~1100) must run before the fixture saves the current week, and steps after the save may now see recency notes from it on "Next week". Re-check every later assertion that mentions recency or "not saved".

## Phase 1: Database

### Overview

`rate_meal` refuses never-saved started plans; a one-off cleanup deletes their ratings and re-picks; pgTAP fixtures that rate a started week save it, and a new pgTAP file covers the unknown state.

### Changes Required:

#### 1. Migration

**File**: `supabase/migrations/20261221120000_unknown_unsaved_plans.sql`

**Intent**: Redefine `rate_meal` (from `20261219120000_not_ordered_marks.sql`) so a plan with `saved_at is null` raises `not_rateable`; then delete every rating on a never-saved started plan and re-pick the owners' unsaved upcoming weeks that offer those meals. Header comment cites S-02 and this plan, as the earlier migrations do.

**Contract**: `public.rate_meal(uuid, smallint)` keeps its signature, privileges and lock (`for share of p`); the new condition is read from the locked plan row. The cleanup is a `do` block (pattern: `20261009090000_repick_unsaved_upcoming_plans.sql`): delete `meal_ratings` whose option belongs to a plan with `saved_at is null and week_start <= private.warsaw_today()`, collecting `(user_id, provider, provider_meal_id)`, then `perform private.repick_unsaved_upcoming(user_id, provider, array_agg(provider_meal_id))` per (user, provider). `get_plan_ratings`, `pick_default_choices`, `set_not_ordered` and `get_plan_recency` are unchanged.

#### 2. pgTAP fixtures

**File**: `supabase/tests/meal_ratings.test.sql`, `rating_ordered_defaults.test.sql`, `date_boundaries.test.sql`, `second_user_isolation.test.sql` (and any other file that rates or expects ratings on a started plan)

**Intent**: Plans that a test rates, or whose ratings a test reads as history, get `saved_at` set (insert value, or an update after `ingest_weekly_plan`), so the tests keep testing what they tested.

**Contract**: Assertions unchanged except where a test deliberately relied on rating an unsaved started plan; `exposed_surface` and `rpc_contract` snapshots unchanged (same signatures).

#### 3. New pgTAP file

**File**: `supabase/tests/unknown_unsaved_plans.test.sql`

**Intent**: Pin the unknown rule.

**Contract**: `rate_meal` on the chosen option of a never-saved started plan (today, and a late-delivered week via `ingest_weekly_plan`) raises `not_rateable`, rating or clearing; the same option on a saved started plan rates; `set_not_ordered` marks and unmarks on a never-saved started plan; the cleanup's delete-and-re-pick logic is exercised if it can be expressed without duplicating the migration (otherwise covered by the manual production check).

### Success Criteria:

#### Automated Verification:

- Database tests pass: `npx supabase test db` (full output saved to a log, per lessons.md)
- Type check and unit tests pass: `npx astro check` and `npm test`

#### Manual Verification:

- On a local stack with a delivered, never-saved current week, `select public.rate_meal(...)` as its user raises `not_rateable`; after setting `saved_at` it rates

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase.

---

## Phase 2: Pages

### Overview

The pages derive the unknown state and render it: dimmed suggested pick, no faces, settled for "All rated", "Not recorded" collapse, a saved status on "This week".

### Changes Required:

#### 1. Unknown helper and slot flag

**File**: `src/lib/plans.ts`, `src/types.ts`

**Intent**: One pure helper decides whether a plan is unknown; `groupPlanOptions` takes it and flags every slot not marked not ordered.

**Contract**: `isPlanUnknown(plan: Pick<WeeklyPlan, "saved_at" | "week_start">, today: string): boolean` = `saved_at === null && week_start <= today`. `PlanSlot` gains `unknown: boolean` (true only when the plan is unknown and the slot isn't marked); `groupPlanOptions` gets the flag as a new optional argument (default false, so the "Next week" editor is untouched).

#### 2. Day rules

**File**: `src/lib/ratings.ts`

**Intent**: An unknown slot counts as settled, and a day whose settled slots include an unknown one collapses as "Not recorded".

**Contract**: `isDayFullyRated` treats `slot.unknown` like `slot.notOrdered`. New `isDayNotRecorded(day)`: every slot unknown or not ordered, at least one unknown. `isDayNotOrdered` unchanged and checked first.

#### 3. Rendering

**File**: `src/components/plan/WeekPlan.astro`, `src/components/plan/MealSlot.astro`, `src/pages/dashboard.astro`

**Intent**: `WeekPlan` computes the flag (it already has `today`) and passes it to grouping. `MealSlot` renders an unknown slot as its suggested pick dimmed (design tokens, e.g. `text-muted-foreground`), with a "Suggested, not recorded" outline badge, and no `MealRating`/`RatingNote`; the "Other options" disclosure and the not-ordered menu stay. The collapsed day shows "Not recorded" instead of "All rated" for `isDayNotRecorded`. "This week" of an unknown plan shows "Not saved: suggested picks" (reuse `formatPlanSavedStatus`) as its status.

**Contract**: No new island; the dimmed slot is server-rendered. The `DayNotOrderedMenu`/`NotOrderedUndo` props are unchanged (an unknown slot has no ratings to confirm).

#### 4. Unit tests

**File**: `src/lib/plans.test.ts`, `src/lib/ratings.test.ts`

**Intent**: Cover the helper's boundaries and the new day rules.

**Contract**: `isPlanUnknown`: saved started → false; unsaved with `week_start === today` → true; unsaved upcoming (`week_start` = tomorrow) → false. `groupPlanOptions` with the flag: marked slots stay `unknown: false`. `isDayFullyRated` / `isDayNotRecorded`: all unknown; unknown + not ordered; all not ordered (→ not "Not recorded").

### Success Criteria:

#### Automated Verification:

- Type check and unit tests pass: `npx astro check` and `npm test`

#### Manual Verification:

- With `npm run dev` and a never-saved current week, "This week" shows each meal dimmed with "Suggested, not recorded", no faces, days collapsed as "Not recorded", and "Not saved: suggested picks"
- On the same week, "Day not ordered" and "<Meal> not ordered" work, and "Undo" brings back "Suggested, not recorded"
- A saved current week still shows faces and "All rated" as before; `/history/<id>` of a never-saved week shows dimmed picks, every day open
- Phone width: the badge fits next to the meal name

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase.

---

## Phase 3: Smoke and e2e

### Overview

Fixtures that rate a current week save it first; both suites gain checks for the unknown week.

### Changes Required:

#### 1. Smoke

**File**: `scripts/smoke.mjs`

**Intent**: Keep the late-delivered, never-saved current week, and first check the unknown state on it: "This week" shows "Suggested, not recorded" and no faces, and `POST /api/ratings` on its chosen meal answers 409 `not_rateable`. Then save it through the service role (PATCH `weekly_plans.saved_at`), and run the existing rating and not-ordered steps against it.

**Contract**: A small service-role write helper next to `serviceRoleRead` (`scripts/smoke.mjs:656`). The "no recency notes while no earlier plan is saved" step stays before the save; later steps are re-checked for recency notes the saved current week now gives "Next week". Comments describing the week as "never saved" (`:462-480`) are updated.

#### 2. e2e

**File**: `tests/e2e/support/` (new helper or extend `deliveries.ts`/`users.ts`), `critical-journey.spec.ts`, `rated-days.spec.ts`, `not-ordered.spec.ts`

**Intent**: A helper saves a delivered started week through the service role; the three rating specs call it after delivering the current week. One new test (in `rated-days.spec.ts` or its own spec) covers the unknown week in the browser: dimmed "Suggested, not recorded", no faces, day collapsed as "Not recorded", a not-ordered mark and undo.

**Contract**: The helper identifies the plan by the e2e user and `week_start`, with the service-role key from the environment (`playwright.config.ts:5`).

### Success Criteria:

#### Automated Verification:

- Type check and unit tests pass: `npx astro check` and `npm test`
- CI: `npm run smoke` and `npm run test:e2e` pass on the PR

#### Manual Verification:

- The smoke and e2e diffs keep every previous assertion's intent (no rating check dropped, only moved after the save)

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase.

---

## Phase 4: Docs

### Overview

Docs describe the unknown state; the PRD records the answer to Open Question 5.

### Changes Required:

#### 1. API docs

**File**: `docs/api.md`

**Intent**: Describe the unknown week in "Ratings" (which meals can be rated: no longer "the suggested pick when the plan was never saved" or "a week first delivered after it started keeps the pick made at delivery"; "Last rated" now comes only from saved weeks), the "All rated"/"Not recorded" collapse, the 409 `not_rateable` reason, and "This week" in the weeks section.

**Contract**: Sections "Weeks on the dashboard and in history", "Ratings", "Not ordered" (marks work on unknown weeks).

#### 2. PRD and walkthrough

**File**: `context/foundation/prd.md`, `docs/dev-walkthrough.md`

**Intent**: PRD: FR-021 gains the decided consequences, FR-013's update names that unknown meals can't be rated, Open Question 5 is marked answered (2026-12-21) with the nutrition part noted as moot until FR-014. Walkthrough step 8 (rating on a never-saved "This week") first shows the unknown week, then saves it in Studio (`update weekly_plans set saved_at = now() …`) as a local stand-in for saving before Monday.

**Contract**: PRD "Open Questions" intro line and item 5; FR-013 and FR-021 notes; walkthrough steps 8-9.

#### 3. Testing docs (added by the Phase 3 review, F1)

**File**: `docs/testing.md`

**Intent**: Describe what Phase 3 changed in the suites: the smoke checks the never-saved current week (no faces, 409 `not_rateable`) and then saves it through the service role before its rating steps; the three rating specs save this week through the service role; `unknown-week.spec.ts` is listed; the env note says the e2e helpers also write `weekly_plans.saved_at`.

**Contract**: The smoke section, the e2e spec list, and the note on the service-role key under the e2e env vars.

### Success Criteria:

#### Automated Verification:

- Prettier leaves the docs unchanged: `npx prettier --check docs context/foundation/prd.md`

#### Manual Verification:

- `docs/api.md` matches the behaviour seen in Phase 2's manual check

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase.

---

## Testing Strategy

### Unit Tests:

- `isPlanUnknown` boundaries (start day, upcoming, saved), slot flag vs not-ordered marks, day rules for all-unknown, mixed and all-marked days.

### Integration Tests:

- pgTAP: `rate_meal` refuses unknown weeks (today's and late-delivered), rates saved started weeks; marks work on unknown weeks.
- Smoke: unknown current week shows no faces and refuses a rating over HTTP, then the saved week rates as before.
- e2e: the unknown week in the browser; the existing rating journeys on a saved current week.

### Manual Testing Steps:

1. Deliver a current week locally (late), open "This week": dimmed picks, "Suggested, not recorded", collapsed "Not recorded" days.
2. Mark a meal and a day not ordered, undo both.
3. Save the week in Studio, reload: faces and "All rated" behave as before.

## Performance Considerations

None: one extra column read in `rate_meal` and a pure check per page render.

## Migration Notes

The migration deletes 2 production ratings irreversibly (decided) and re-picks that account's unsaved upcoming weeks offering those meals. Push it after the PR's CI is green and before merging (`docs/deployment.md`); afterwards run the read-only count (ratings on plans with `saved_at is null and week_start <= today`) against production and expect 0.

## References

- Frame: `context/archive/2026-12-18-no-order-day/frame.md` (unknown vs not ordered)
- Similar implementation: S-01 `context/archive/2026-12-18-no-order-day/plan.md`; `supabase/migrations/20261219120000_not_ordered_marks.sql:53,207`
- One-off re-pick pattern: `supabase/migrations/20261009090000_repick_unsaved_upcoming_plans.sql`
- PRD: FR-021, FR-013, Open Question 5 (`context/foundation/prd.md`)
- Issue: #248; phase sub-issues: #261 (Phase 1), #262 (Phase 2), #263 (Phase 3), #264 (Phase 4)

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Database

#### Automated

- [x] 1.1 Database tests pass: `npx supabase test db` (full output saved to a log, per lessons.md) — 921bc6c
- [x] 1.2 Type check and unit tests pass: `npx astro check` and `npm test` — 921bc6c

#### Manual

- [x] 1.3 On a local stack with a delivered, never-saved current week, `select public.rate_meal(...)` as its user raises `not_rateable`; after setting `saved_at` it rates — 921bc6c

### Phase 2: Pages

#### Automated

- [x] 2.1 Type check and unit tests pass: `npx astro check` and `npm test` — 03cba59

#### Manual

- [x] 2.2 With `npm run dev` and a never-saved current week, "This week" shows each meal dimmed with "Suggested, not recorded", no faces, days collapsed as "Not recorded", and "Not saved: suggested picks" — 03cba59
- [x] 2.3 On the same week, "Day not ordered" and "<Meal> not ordered" work, and "Undo" brings back "Suggested, not recorded" — 03cba59
- [x] 2.4 A saved current week still shows faces and "All rated" as before; `/history/<id>` of a never-saved week shows dimmed picks, every day open — 03cba59
- [x] 2.5 Phone width: the badge fits next to the meal name — 03cba59

### Phase 3: Smoke and e2e

#### Automated

- [x] 3.1 Type check and unit tests pass: `npx astro check` and `npm test` — 1d540fe
- [x] 3.2 CI: `npm run smoke` and `npm run test:e2e` pass on the PR — 2167711

#### Manual

- [x] 3.3 The smoke and e2e diffs keep every previous assertion's intent (no rating check dropped, only moved after the save) — 1d540fe

### Phase 4: Docs

#### Automated

- [x] 4.1 Prettier leaves the docs unchanged: `npx prettier --check docs context/foundation/prd.md` — 52c3616

#### Manual

- [x] 4.2 `docs/api.md` matches the behaviour seen in Phase 2's manual check — 52c3616
