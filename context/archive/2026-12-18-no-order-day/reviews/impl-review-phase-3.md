<!-- IMPL-REVIEW-REPORT -->

# Implementation Review: Mark a whole day or a single meal as not ordered

- **Plan**: context/changes/no-order-day/plan.md
- **Scope**: Phase 3 of 4
- **Reviewed phases**: 3
- **Date**: 2026-12-20
- **Verdict**: NEEDS ATTENTION
- **Findings**: 0 critical, 2 warnings, 4 observations

## Verdicts

| Dimension           | Verdict |
| ------------------- | ------- |
| Plan Adherence      | WARNING |
| Scope Discipline    | PASS    |
| Safety & Quality    | WARNING |
| Architecture        | PASS    |
| Pattern Consistency | WARNING |
| Success Criteria    | PASS    |

The deviations approved during manual testing are implemented consistently on all three views: one "…" menu per day instead of text buttons, no dish name on a marked meal, `?tab=` in the dashboard URL, the toggle split into DayNotOrderedMenu / NotOrderedMenu / NotOrderedUndo with a live-rating event, the compact fully marked day in the editor, and the stock `bg-black/50` overlay. Nothing from "What We're NOT Doing" is violated. `?tab=` is matched against a whitelist (`openPlanTab`), so nothing from the URL reaches the page.

## Findings

### F1 — A rating can be deleted without confirmation when the day menu hydrates late

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/components/hooks/useRatedOptions.ts:22, src/components/plan/WeekPlan.astro:139
- **Detail**: `DayNotOrderedMenu` hydrates `client:visible` and only hears `mo:meal-rated` once mounted. With the day header off-screen and the meal's faces on-screen (common after a mark's reload restores the scroll position), a rating saved then is announced before the menu exists. The menu later starts from the server's `ratedOptionIds`, so "<Meal> not ordered" or "Day not ordered" deletes that rating without the dialog. The e2e keeps Monday's header in view, so it can't see this.
- **Fix**: Keep a module-level `Map<optionId, rated>` in useRatedOptions.ts that `announceRating` writes and the `useState` initializer merges over `ratedOptionIds` (islands on a page share the module instance).
- **Decision**: FIXED — module-level map of announced ratings in useRatedOptions.ts

### F2 — Plan doesn't record the approved deviations

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: context/changes/no-order-day/plan.md (Phase 3)
- **Detail**: The menu, no dish name, `?tab=`, the component split and the editor's compact day live only in the 41c0228 commit message. Phase 4 writes `docs/api.md` from the plan, and the final review compares against it.
- **Fix**: Add a short "Phase 3 addendum (decided in manual testing)" under Phase 3's Overview, outside the Progress section, listing the six deviations; Phase 4 documents the shipped behaviour.
- **Decision**: FIXED — addendum under Phase 3's Overview in plan.md

### F3 — Editor controls use `disabled` while pending, so focus drops

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Pattern Consistency
- **Location**: src/components/plan/UpcomingWeekEditor.tsx:90, :252, :275
- **Detail**: The "…" trigger and Undo buttons in the editor get `disabled={pending || locked}`; the server-view versions in the same commit use `aria-disabled` for pending precisely because "a disabled button loses focus". After a pick, Radix returns focus to a trigger that is now disabled, so focus falls to `<body>`. The swap radios had the same behaviour before this phase.
- **Fix**: Use `aria-disabled={pending}` plus `disabled={locked}` on the editor's trigger and Undo buttons, as NotOrderedMenu/NotOrderedUndo do.
- **Decision**: FIXED — editor's "…" and Undo use aria-disabled={pending}, disabled={locked}

### F4 — A pick while a mark is in flight is silently dropped

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/components/plan/DayNotOrderedMenu.tsx:77
- **Detail**: `aria-disabled` doesn't stop the menu opening. Until the reload, a second pick is ignored by `submit`, and for a rated meal the confirmation dialog still opens and its confirm does nothing.
- **Fix**: Return early from `onSelect` when `pending`.
- **Decision**: FIXED — DayNotOrderedMenu ignores picks while pending

### F5 — Editor mark 409 doesn't set `locked`, unlike a swap

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Pattern Consistency
- **Location**: src/components/hooks/usePlanChoices.ts (markNotOrdered)
- **Detail**: A swap 409 means the week started and sets `locked`; a mark 409 (`mark_locked`) only shows the message. Unreachable for "Next week" (cut-off is `meal_date < today − 7`), and setting `locked` would wrongly show "plan has started". Intentional per the Phase 3 implementation notes, but undocumented in code.
- **Fix**: Add a one-line comment in `markNotOrdered` saying why a 409 doesn't lock.
- **Decision**: FIXED — comment in markNotOrdered on why a 409 doesn't lock

### F6 — Mark error text can squeeze the day title on a phone

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/components/plan/DayNotOrderedMenu.tsx (error paragraph), rendered in WeekPlan.astro's CardAction
- **Detail**: The `role="alert"` message sits in the header's narrow right column; a long one ("You're signed out. Reload the page…") widens it and squeezes the day title. Only on a failed mark.
- **Fix**: Leave as is; revisit if it shows up. (Moving it below the header means splitting the island across header and content.)
- **Decision**: ACCEPTED — left as is, per its recommended fix

Not raised: `dayCard`/`waitForHydration` are copied from rated-days.spec.ts instead of moved into `tests/e2e/support/` (optional tidy-up).
