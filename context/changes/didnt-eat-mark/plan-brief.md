# "Didn't eat" mark — Plan Brief

> Full plan: `context/changes/didnt-eat-mark/plan.md`

## What & Why

A chosen meal the user didn't have (given away, spoiled) can't honestly be rated, so its day on "This week" never collapses. This change, roadmap S-03 (#249), adds "Didn't eat" as a sixth choice next to the five faces. It settles the meal without counting as a rating.

## Starting Point

Each chosen meal has at most one `meal_ratings` row, a rating from 1 to 5, written only by `rate_meal`. Those ratings drive "Last rated" and the suggested picks. S-01 added "not ordered" and S-02 "unknown"; both already settle a day.

## Desired End State

Under a rateable meal, a crossed-cutlery icon follows the faces after a thin divider. Tapping it sets "Didn't eat"; tapping it again, or a face, changes it. A day with nothing eaten collapses as "Not eaten". Recency notes skip the meal, and "Last rated" keeps showing its latest real rating.

## Key Decisions Made

| Decision                  | Choice                                                         | Why (1 sentence)                                                                         | Source  |
| ------------------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ------- |
| Rules                     | Same as ratings: chosen meal, 7-day window, change or clear    | It is another answer to "How was it?".                                                   | Roadmap |
| Effect on ratings         | None; the latest real rating still counts                      | Not eating a meal says nothing about its taste.                                          | Roadmap |
| Recency notes             | Skip a not-eaten meal                                          | The user mostly wants to know when they last ate it; FR-008 already skips meals not had. | Plan    |
| Control                   | Single-colour icon after a divider; the text names it once set | A text button looked bad in S-01, and a coloured emoji would read as a rating.           | Plan    |
| Day line                  | "Not eaten" when no meal is rated, otherwise "All rated"       | Never claims ratings on a day that has none.                                             | Plan    |
| Not ordered over the mark | Replaces it without asking                                     | One tap sets the mark again; a real rating still asks.                                   | Plan    |
| Storage                   | `not_eaten` flag in `meal_ratings`, with no rating             | One row per meal makes a rating and the mark mutually exclusive.                         | Plan    |
| Write path                | New `mark_not_eaten`; `rate_meal` keeps its signature          | The migration goes live before the new code, so the deployed Worker must keep working.   | Plan    |

## Scope

**In scope:**

- The flag, `mark_not_eaten`, and ratings, picks and recency skipping marks
- `POST /api/ratings` accepting `"not_eaten"`, the control, the read-only note, the "Not eaten" line
- pgTAP, unit, smoke and e2e tests; docs and PRD

**Out of scope:**

- Marking future meals, never-saved weeks or a whole day at once
- Recency notes with two dates, and how often a meal is on the menu

## Architecture / Approach

The checks in `rate_meal` move to a private SQL helper shared with `mark_not_eaten`. The three functions that read history skip marks. The app carries one value (`1`-`5`, `"not_eaten"` or none) through the existing route, hook and island.

## Phases at a Glance

| Phase                 | What it delivers                               | Key risk                                                      |
| --------------------- | ---------------------------------------------- | ------------------------------------------------------------- |
| 1. Database           | Flag, function, readers skip marks, pgTAP      | A reader left unfiltered would hide an earlier real rating    |
| 2. API and page logic | Route, plan read, day rules, unit tests, smoke | Treating the mark as a rating in the not-ordered confirmation |
| 3. UI                 | Control, read-only note, day line, e2e         | The row's look and fit on a phone                             |
| 4. Docs               | `docs/`, PRD                                   | —                                                             |

**Prerequisites:** S-01 (done); local Supabase running.
**Estimated effort:** 4 phases, each ending with your check; smaller than S-01, as no new table or menu is needed.

## Open Risks & Assumptions

- Assumed: "Didn't eat" replaces a rating without asking, as tapping another face does.
- The icon is judged in the browser in Phase 3; if it doesn't work there, the fallback is the day's "…" menu, which would need its own undo.
- On a phone the buttons probably move below "How was it?", adding a line per rateable meal.

## Success Criteria (Summary)

- A meal the user didn't have no longer keeps its day open.
- Marking it never changes what "Last rated" or the suggested picks take from other days' ratings.
- A recency note never counts a meal the user marked as not eaten.
