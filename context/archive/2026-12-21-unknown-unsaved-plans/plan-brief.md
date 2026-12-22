# Never-saved started plans show unknown meals — Plan Brief

> Full plan: `context/changes/unknown-unsaved-plans/plan.md`
> Frame brief: `context/archive/2026-12-18-no-order-day/frame.md` (shared with S-01)

## What & Why

A slot is a known meal, known nothing (not ordered, S-01) or unknown (never recorded). This change, roadmap S-02 (#248), handles the third. A week that started and was never saved was mostly ordered, but mo-web doesn't know what was ordered, so it must stop treating the suggested picks as the user's choices. The harm seen: rating prompts and "her plan" in a household account that never saves.

## Starting Point

A started week can't be saved, so these are weeks nobody saved by Sunday, or weeks delivered late. Recency notes already ignore them. Everything else treats them as chosen: rating faces, "All rated", and their ratings feed "Last rated" and suggested picks. Production has 10 such weeks (one account) holding 2 ratings.

## Desired End State

On "This week" and `/history/<id>`, such a week shows its suggested picks dimmed with "Suggested, not recorded" and no faces. Its days collapse as "Not recorded" on "This week". Not-ordered marks still work. The rating API refuses those meals, and no rating on such a week exists any more.

## Key Decisions Made

| Decision                     | Choice                                                                 | Why (1 sentence)                                                                                        | Source |
| ---------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ------ |
| Unknown vs not ordered       | Unknown, a separate state; never stored as "not ordered"               | Those weeks were mostly ordered, so "not ordered" would be a new false record.                          | Frame  |
| Rating unknown meals (OQ 5)  | No faces; `rate_meal` answers 409 `not_rateable`                       | Removes exactly the reported harm and extends FR-008's "claim nothing rather than something false".     | Plan   |
| How an unknown meal looks    | Suggested pick dimmed, "Suggested, not recorded"                       | Smallest change and keeps the likely-ordered dish visible, while no longer presenting it as the choice. | Plan   |
| Old ratings on unknown weeks | Delete in the migration, then re-pick affected unsaved weeks           | One rule with no "rated = known" exception; costs 2 production ratings, 21 days old.                    | Plan   |
| "All rated" and marks        | Unknown slots count as settled; collapse as "Not recorded"; marks stay | No open card with nothing to do, and travel days can still be recorded.                                 | Plan   |
| Where the rule lives         | Derived (`saved_at is null and week_start <= today`), no column        | A started week can't become saved, so the state never needs storing.                                    | Plan   |
| Rateable fixtures            | Save the current week via the service-role key in smoke and e2e        | Models "saved before it started"; the full smoke never runs against production.                         | Plan   |

## Scope

**In scope:**

- Migration: `rate_meal` guard, one-off rating delete and re-pick; pgTAP fixtures and a new pgTAP file
- `isPlanUnknown`, a slot flag, day rules, dimmed slot rendering, "This week" status; unit tests
- Smoke and e2e fixtures plus unknown-week checks
- `docs/api.md`, PRD (FR-013, FR-021, Open Question 5), dev walkthrough

**Out of scope:**

- An "I had this" action, rating unknown meals, nutrition summaries (parked)
- Recency notes, the "Next week" editor, history list labels

## Architecture / Approach

The state is derived in both layers. The database enforces it where a write could contradict it (`rate_meal`). Pages compute it with one pure helper passed into `groupPlanOptions`, which flags unmarked slots. After the one-off delete, unknown weeks hold no ratings, so `get_plan_ratings`, `pick_default_choices` and "Last rated" need no change. This is the same argument S-01 used for marked slots.

## Phases at a Glance

| Phase            | What it delivers                                               | Key risk                                             |
| ---------------- | -------------------------------------------------------------- | ---------------------------------------------------- |
| 1. Database      | `rate_meal` guard, delete and re-pick, pgTAP                   | Many pgTAP fixtures rate unsaved started plans today |
| 2. Pages         | Dimmed "Suggested, not recorded" slot, "Not recorded" collapse | Badge fit on phone width                             |
| 3. Smoke and e2e | Save-a-started-week helper, unknown-week checks                | Smoke steps after the save may now see recency notes |
| 4. Docs          | `docs/api.md`, PRD, walkthrough                                | —                                                    |

**Prerequisites:** S-01 done (it is); local Supabase stack.
**Estimated effort:** ~2–3 sessions across 4 phases.

## Open Risks & Assumptions

- Between the migration push and the deploy, the old Worker shows faces that answer 409. The 409 message in `MealRating` needs checking.
- The 2 deleted ratings may have been real; the decision accepts that loss.
- CI smoke and e2e fail on the branch between phases 1 and 3, which is fine inside one PR.

## Success Criteria (Summary)

- A never-saved started week never asks for a rating and never presents its picks as the user's choices.
- Saved weeks behave exactly as before, and not-ordered marks work on every week.
- No rating on a never-saved started week exists in production after the migration.
