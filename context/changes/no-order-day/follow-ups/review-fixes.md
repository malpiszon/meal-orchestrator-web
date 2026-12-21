# Review fixes

## From impl-review-phase-1 (F4): carry `set_not_ordered` semantics into Phase 2 and Phase 4

- **Phase 2** (`setNotOrdered`, `POST /api/plans/not-ordered`): `slots` in the 200 response is the number of slots the call applied to, in both directions. Marking or unmarking a day returns the number of slots the plan offers that day, not the number of marks added or removed. A null `notOrdered` raises 22004 in SQL; the route's zod schema already rejects it with 400.
- **Phase 4** (`docs/api.md`, "Not ordered"): document that return value. Marking deletes every rating in the marked slots (only the chosen option can be rated). A mark on a slot that a re-send dropped stays stored and shows again when a later re-send brings the slot back. While the slot is gone, undoing that one meal returns 404 `not_found`, and undoing the whole day removes it.

## From impl-review-phase-2 (F2): carry into Phase 3

- **"Next week" editor**: `dashboard.astro` still calls `groupPlanOptions` for the editor without marks. Pass `upcomingPlan.plan_not_ordered_slots` there, so a mark on an upcoming week shows.
- **Fully marked day on "This week"**: since Phase 2, `isDayFullyRated` counts marked slots, so a day where every meal is marked collapses under "All rated". Check `isDayNotOrdered` first and render the compact "Not ordered" card instead, as the plan describes.
