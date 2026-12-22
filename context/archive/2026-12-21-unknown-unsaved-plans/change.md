---
change_id: unknown-unsaved-plans
title: Unknown unsaved plans
status: archived
created: 2026-12-21
updated: 2026-12-22
archived_at: 2026-12-22T13:07:18Z
---

## Notes

<!-- Free-form notes for this change: links, ad-hoc context, decisions that don't belong in research/frame/plan. -->

- Deploy-order window (migration pushed, old Worker live): checked in the full review. A face tap on an unknown week gets 409 `not_rateable`; `useMealRating.ts` then locks the faces, reverts the optimistic rating and shows "Rating for this meal has closed." Acceptable for the minutes before merge; no code change.
