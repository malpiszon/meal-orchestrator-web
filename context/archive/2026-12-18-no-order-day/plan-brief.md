# Mark a whole day or a single meal as not ordered — Plan Brief

> Full plan: `context/changes/no-order-day/plan.md`
> Frame brief: `context/changes/no-order-day/frame.md`

## What & Why

mo-web treats every slot as "ordered: the chosen or suggested meal". In reality a slot is in one of three states: a known meal, known nothing (not ordered), or unknown (never recorded). This change, roadmap S-01 (#247), adds the second state: the user marks a meal or a whole day as not ordered (travel, a dropped dessert). From then on mo-web stops asking to rate that meal, stops citing it in recency notes, and lets its day collapse to "All rated".

## Starting Point

Every slot always has exactly one chosen option. The suggested-pick logic refills any empty slot on every delivery and late rating, so an empty slot can't serve as "not ordered". Choices lock on the plan's first day, ratings use a 7-day window, and "This week" is read-only.

## Desired End State

"Not ordered" and "Day not ordered" controls are on "Next week", "This week" and past weeks, editable until the meal's rating window closes. A marked meal shows "Not ordered" with "Undo", and undo brings back the dish that was chosen. Marking a rated meal asks first, then deletes its rating. A mark never changes whether the plan is saved.

## Key Decisions Made

| Decision                  | Choice                                                                      | Why (1 sentence)                                                                                                   | Source |
| ------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------ |
| Unsaved weeks             | Not marked "not ordered"; they're "unknown", handled in S-02                | Those weeks were mostly ordered, so "not ordered" would be a new false record.                                     | Frame  |
| Editable after the lock   | Yes, per day                                                                | No-order decisions are made during the week, within the provider's window.                                         | Frame  |
| Cut-off (PRD OQ 4)        | While `meal_date >= today − 7` (the rating window); future days always      | One date rule for a past meal, and a forgotten mark can still be fixed.                                            | Plan   |
| Marking a rated meal      | Ask to confirm, then delete the rating (and re-pick unsaved upcoming weeks) | One action for the user. Re-picking keeps suggested picks in line with ratings, as clearing a rating already does. | Plan   |
| Does a mark save the plan | No, never                                                                   | A mark records only the order; confirming the week stays a swap or "Keep these picks".                             | Plan   |
| Day vs. meal mark         | A day mark = every meal of the day; undoing the day unmarks them all        | One kind of stored mark; unmarking one meal of a marked day just works.                                            | Plan   |
| Storage                   | Separate table keyed by slot, not an empty `is_chosen`                      | Survives re-delivery, isn't refilled by the suggested-pick logic, and keeps the dish for undo.                     | Plan   |
| "This week" / history UI  | Small island button that reloads the page; "Next week" updates in place     | Avoids rewriting server-rendered day cards in React; matches the "collapse on next load" behaviour.                | Plan   |

## Scope

**In scope:**

- `plan_not_ordered_slots` table, `set_not_ordered` RPC with the cut-off, a shared re-pick helper, `rate_meal` refusing marked slots, recency ignoring them
- `POST /api/plans/not-ordered`, marks loaded with plans, "All rated" counting marks
- Controls on all three plan views, a confirmation dialog, pgTAP, unit, smoke and e2e tests
- `docs/api.md`, PRD (Open Question 4, FR-020, US-09), dev walkthrough

**Out of scope:**

- Unknown never-saved plans (S-02), "Didn't eat" (S-03), nutrition summaries (parked)
- Restoring a rating on undo, saving the plan through a mark, changing dishes after the lock

## Architecture / Approach

All rules live in one `security definer` SQL function, `set_not_ordered`, which checks ownership, the slot and the cut-off. It upserts or deletes mark rows, and when marking it deletes ratings and calls the re-pick helper extracted from `rate_meal`. `rate_meal` and `get_plan_recency` check the marks table. Because a marked slot can never hold a rating, "Last rated" and the suggested pick need no change. The Astro route validates with zod and maps errors. Pages read marks through the existing plan select, and `groupPlanOptions` flags each slot.

## Phases at a Glance

| Phase           | What it delivers                                                  | Key risk                                                       |
| --------------- | ----------------------------------------------------------------- | -------------------------------------------------------------- |
| 1. Database     | Marks table, RPC, re-pick helper, rating and recency rules, pgTAP | Moving the re-pick loop out of `rate_meal` without changing it |
| 2. API and read | Route, service, marks in plan reads, "All rated", unit and smoke  | Smoke fixtures need a current week inside the window           |
| 3. UI           | Controls on three views, confirmation dialog, e2e                 | Fitting extra controls on phone width next to the faces        |
| 4. Docs         | `docs/api.md`, PRD, walkthrough                                   | —                                                              |

**Prerequisites:** local Supabase stack. No other roadmap items needed (S-01 has none).
**Estimated effort:** ~3–4 sessions across 4 phases.

## Open Risks & Assumptions

- Assumes the provider allows dropping single meals, which is how the dessert case came up.
- The re-pick after a deleted rating changes picks on an unsaved upcoming week. An open "Next week" tab shows them only after a reload (same as late ratings today).
- Marks of a slot that a later re-send drops are left in place, unseen. They come back if the slot does.

## Success Criteria (Summary)

- The user can mark and undo a meal or a day on any plan view, until the rating window closes, and the mark survives a re-send.
- Marked meals never ask for a rating, never appear in recency notes, and never keep a day from collapsing to "All rated".
- No rating is deleted without the user confirming it.
