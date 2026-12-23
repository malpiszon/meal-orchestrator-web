---
project: mo-web
version: 1
status: draft
created: 2026-10-10
updated: 2026-12-22
prd_version: 1
main_goal: quality
top_blocker: time
milestone_id: plans-match-orders
milestone_seq: 3
milestone_status: done
tracker: github-issues
gh_milestone: "M-3: Plans match what was ordered and eaten"
---

# Roadmap: mo-web

> Derived from `context/foundation/prd.md` (US-09, FR-020, FR-021, Open Questions 4–6; updated 2026-12-18 from the `no-order-day` frame) + the parked "Didn't eat" mark (proposed 2026-10-30) + auto-researched codebase baseline.
> Edit-in-place; the next milestone continues this file. Archive only when an independent roadmap replaces it.
> Slices below are listed in dependency order. The "At a glance" table is the index.

## Milestone

**M-3: Plans match what was ordered and eaten** — Status: done

- **Intent:** a slot in a plan can be a known meal, known nothing (the user marked it not ordered, or the meal wasn't eaten) or unknown (a started plan the user never saved), and every page treats each state honestly: no rating prompts, recency notes or "All rated" blockers for meals the user didn't have or never recorded. No-order decisions made during the week, within the provider's window, can be recorded too.
- **Source materials:** `context/foundation/prd.md` (v1, updated 2026-12-18): US-09, FR-020, FR-021 and Open Questions 4–6, from `context/archive/2026-12-18-no-order-day/frame.md`; plus the parked "Didn't eat" mark (user, 2026-12-19: it joins M-3, which answers PRD Open Question 6).
- **Done when:** S-01 to S-03 are `done`. S-03 (from the parked item) may instead go back to `## Parked`, with its issue closed as not planned, if time runs short (`top_blocker: time`).
- **Scope anchors:** US-09, FR-020, FR-021; the "Didn't eat" mark traces to FR-013 and US-08, with the FR-008 and FR-013 updates of 2026-12-18.

## Vision recap

Meal Orchestrator (MO) emails a weekly meal recommendation; mo-web receives that week, keeps each user's plan history, shows when each meal last appeared, and lets the user swap, save and rate meals. M-1 shipped that loop and M-2 made it hard to break. M-3 fixes what the loop assumes: every slot holds the meal the user had. In practice a day may not be ordered (travel), one meal may be dropped from an order (dessert), a meal may not be eaten, and a week the user never saved in mo-web was mostly ordered at the provider but isn't known. Today these show up as rating prompts and "your plan" for meals the user didn't pick, seen in another household user's account.

## North star

**S-01: the user can mark a whole day or a single meal as not ordered, and undo it, until a per-day cut-off** — the north star is the smallest item whose success proves the milestone works, so it goes first. It brings in the "known nothing" slot state and the in-week editing that S-02 and S-03 build on, and it settles the cut-off (PRD Open Question 4), the milestone's first real rule change since M-1.

## At a glance

| ID   | Change ID             | Outcome (user can …)                                                                         | Prerequisites | PRD refs               | Status |
| ---- | --------------------- | -------------------------------------------------------------------------------------------- | ------------- | ---------------------- | ------ |
| S-01 | no-order-day          | mark a whole day or a single meal as not ordered, and undo it, until a per-day cut-off       | —             | US-09, FR-020          | done   |
| S-02 | unknown-unsaved-plans | see a started plan they never saved as unknown meals, not as their choices                   | S-01          | FR-021, FR-008, FR-013 | done   |
| S-03 | didnt-eat-mark        | mark a meal they had chosen as not eaten, which settles its day without counting as a rating | S-01          | FR-013, US-08          | done   |

## Baseline

What's already in place in the codebase as of `2026-12-19` (auto-researched + user-confirmed). The app is complete for M-1 and M-2 (see Milestone History); no foundations are needed.

- **Frontend:** present — `src/pages/dashboard.astro` ("This week" / "Next week" tabs), `src/pages/history/`, `src/components/plan/`.
- **Backend / API:** present — `src/pages/api/{plans,ratings.ts,mo,auth}`; plan rules live in SQL functions.
- **Data:** partial for M-3 — `plan_choices` (`supabase/migrations/20261003120000_plan_choices.sql`) gives every slot exactly one chosen option and has no "not ordered" or "unknown" state; meal choices lock for the whole week on the plan's first day. Recency notes already ignore never-saved plans (`20261007120000_recency_saved_plans_only.sql`).
- **Auth:** present — Supabase SSR client and `src/middleware.ts`, invitation-only.
- **Deploy / infra:** present — Cloudflare Workers; CI runs lint, unit, pgTAP, migration replay, smoke and e2e, and deploys on merge.
- **Observability:** present — Sentry for unhandled and handled faults (M-2); the remaining audit findings stay parked.
- **Nutrition summary:** absent — FR-014/FR-015 are parked, so FR-020's "left out of the nutrition summary" rule has nothing to apply to until they are built (see `## Parked`).

## Foundations

None: every layer M-3 touches is present. The new slot states are introduced by S-01, the first slice that needs them.

## Slices

### S-01: Mark a day or a meal as not ordered (north star)

- **Outcome:** user can mark a whole day, or a single meal, of a plan as not ordered and undo the mark, also after the plan's first day until a per-day cut-off; a meal marked not ordered asks for no rating, gives no recency note on later plans, and doesn't keep its day from collapsing to "All rated".
- **Change ID:** no-order-day
- **PRD refs:** US-09, FR-020
- **Prerequisites:** —
- **Parallel with:** —
- **Blockers:** —
- **Unknowns:**
  - PRD Open Question 4: until when can a day or a meal be marked or unmarked, the day itself or later as a correction (e.g. within the rating window)? — Owner: this item's `/10x-plan`. Block: no.
- **Risk:** first change to the slot model since M-1 and the first edit allowed after a plan's first day; it goes first because S-02 and S-03 reuse its "no meal" treatment in ratings, recency and "All rated", and pgTAP must pin the cut-off before anything builds on it.
- **Status:** done

### S-02: Never-saved started plans show unknown meals

- **Outcome:** user sees a plan that has started and was never saved with its meals shown as unknown, not as their choices, because mo-web doesn't know what was ordered.
- **Change ID:** unknown-unsaved-plans
- **PRD refs:** FR-021, FR-008, FR-013
- **Prerequisites:** S-01
- **Parallel with:** S-03
- **Blockers:** —
- **Unknowns:**
  - PRD Open Question 5: do the suggested picks of a never-saved started plan keep rating prompts, or show none? Do they count toward "All rated"? (Ratings feed the suggested picks, and those weeks were mostly ordered.) — Owner: this item's `/10x-plan`. Block: no.
- **Risk:** this is the harm actually seen (rating prompts and "her plan" on weeks another household user never saved); it waits for S-01 so the two states ("known nothing" and "unknown") are designed side by side and stay distinct, instead of "unknown" being stored as "not ordered" (the frame showed those weeks were mostly ordered).
- **Status:** done

### S-03: "Didn't eat" mark

- **Outcome:** user can mark a chosen meal as not eaten, within the rating window, and change or clear the mark; it settles the day for "All rated" and has no other effect on ratings.
- **Change ID:** didnt-eat-mark
- **PRD refs:** FR-013, US-08
- **Prerequisites:** S-01
- **Parallel with:** S-02
- **Blockers:** —
- **Unknowns:**
  - Do recency notes still count a not-eaten meal? Counting it keeps the PRD Non-Goal "history tracks the user's planned choices, not consumption"; skipping it changes that Non-Goal. — Owner: this item's `/10x-plan`. Block: no.
- **Risk:** from the parked item (2026-10-30; its "cancelled" case is now FR-020, so this covers given away and spoiled). Agreed so far: a sixth choice next to the five faces; it follows the rating rules (only the chosen meal, same 7-day window, can be changed or cleared, read-only outside the window); the Next-week order, the suggested pick and "Last rated" ignore it and keep using the meal's latest real rating, never treating it as "unrated". First to go back to `## Parked` if time runs short.
- **Status:** done

## Backlog Handoff

| Roadmap ID | Issue                                                                 | Change ID             | Suggested issue title                            | Ready for `/10x-plan` | Notes                                               |
| ---------- | --------------------------------------------------------------------- | --------------------- | ------------------------------------------------ | --------------------- | --------------------------------------------------- |
| S-01       | [#247](https://github.com/malpiszon/meal-orchestrator-web/issues/247) | no-order-day          | Mark a whole day or a single meal as not ordered | yes                   | Run `/10x-plan no-order-day`; frame.md exists       |
| S-02       | [#248](https://github.com/malpiszon/meal-orchestrator-web/issues/248) | unknown-unsaved-plans | Show never-saved started plans as unknown meals  | no                    | After S-01                                          |
| S-03       | [#249](https://github.com/malpiszon/meal-orchestrator-web/issues/249) | didnt-eat-mark        | "Didn't eat" mark for a chosen meal              | no                    | After S-01; parallel with S-02 (own Supabase stack) |

## Open Roadmap Questions

None roadmap-wide. PRD Open Questions 4 and 5 are per-slice unknowns of S-01 and S-02. Open Question 6 was answered 2026-12-19: the rest of the "Didn't eat" mark (given away, spoiled) joins M-3 as S-03.

## Parked

- **Mutation testing for unit tests (Stryker, S-06, MS-06)** — Why parked: StrykerJS 10.0.0's Vitest runner reports every covered mutant as Survived on Vitest 5 (upstream [stryker-js#6210](https://github.com/stryker-mutator/stryker-js/issues/6210); fix PRs #6214 and #6247 unmerged as of 2026-10-17), and patching the runner ourselves isn't worth maintaining (decided 2026-10-17). Resume when a vitest-runner release fixes #6210 (check `npm view @stryker-mutator/vitest-runner version`): reopen [#124](https://github.com/malpiszon/meal-orchestrator-web/issues/124), update `context/changes/testing-mutation-stryker/research.md` (still open: run time, so CI or local only) and run `/10x-plan testing-mutation-stryker`. Run Stryker with `TZ=Pacific/Honolulu` set (stryker-js#5982).
- **Remaining observability-audit findings** — Why parked: outside M-2's critical scope (decided 2026-10-12). From `context/audits/observability/2026-10-12_mo-delivery-week-edit-auth-ratings-history.md` §6 steps 5–7: browser save and rating reporting with an island error boundary (W5, R6, X8), logging the expected 404/409/400/401 outcomes and invariants (W2, W4, W9, W10, R1, R3, R4, R5, D7, A5, A8), and the low-severity polish (X6, X7, X9, D5, D8, D9, D10, A7, A9, A10, R7, R8, W7, W8). A candidate for a later milestone; re-run `/10x-observability-audit` first.
- **Visual or snapshot tests of shadcn components** — Why parked: test-plan §7; generated components, and the look changes in the parked UI review.
- **Load and performance tests** — Why parked: test-plan §7; 2–4 users and one delivery a week.
- **More keep-alive tests** — Why parked: test-plan §7; the smoke already checks the Cron Trigger's success and failure modes.
- **No AI/LLM use in mo-web** — Why parked: PRD §Non-Goals.
- **No integration with the food provider's panel** — Why parked: PRD §Non-Goals.
- **No intermediary delivery layer or automatic retry between MO and mo-web** — Why parked: PRD §Non-Goals; failed deliveries are retried manually.
- **No roles or admin features** — Why parked: PRD §Non-Goals.
- **No mo-web → MO integration** — Why parked: PRD §Non-Goals; future work.
- **No detection of whether a meal was actually eaten** — Why parked: PRD §Non-Goals. A not-ordered mark (S-01) and a "Didn't eat" mark (S-03) are the user recording facts, not detection.
- **No mirroring of providers' meal-change deadlines** — Why parked: PRD §Non-Goals. Meal swaps stop on a plan's first day; not-ordered marks stop at their own per-day cut-off (FR-020, S-01).
- **No custom domain** — Why parked: PRD §Non-Goals; would require moving the `malpiszon.net` DNS zone.
- **FR-006 multi-factor login** — Why parked: nice-to-have; speed goal.
- **FR-014 / FR-015 nutritional summaries and comparison** — Why parked: nice-to-have, now unblocked (2026-10-17): the checked MO run carried protein, fat, saturated fat, carbs, sugar, fibre and salt for every variant, the contract permits missing values, and mo-web stores each supplied value; only the screens are missing. When built, leave out meals marked not ordered (FR-020) and decide how never-saved started plans count (FR-021, S-02).
- **Meal statistics** — Why parked: nice-to-have, outside M-3 (proposed 2026-12-22, while planning S-03). The user likes to check how often a meal comes back to the menu, e.g. "on the menu 4 times in 8 weeks". Recency notes don't answer that: they give only the latest date, and only for meals chosen in saved plans. mo-web already stores every option of each delivered week, so no change in MO is needed. Open when picked up: which numbers to show (times offered, chosen, eaten, average rating), where (next to the meal or on its own page), and over what period. "Eaten" would have to leave out meals marked not ordered (FR-020) or not eaten (S-03) and never-saved started weeks (FR-021). Needs a new FR in the PRD.
- **FR-016 import of MO's historical logs** — Why parked: nice-to-have; not pursued (decided 2026-10-17). MO keeps no history from before mo-web: its debug artifacts start on 2026-09-29, mostly repeat one week, and mo-web already received those weeks. Sending older entries would need new development in MO. Revisit only if that is built.
- **Automatic retry or re-invite of a failed invitation** — Why parked: nice-to-have, outside the MVP (decided while planning S-04, 2026-10-04; wording updated 2026-10-17). If the invitation email can't be sent (rate limit, SMTP down), the delivery still stores the week and returns 200 with `invitation_sent: false`, and the account stays unconfirmed. Since S-10 the failure is reported to Sentry as a `mo_delivery.invite` warning (which notifies Discord), and the user can set a password through "Forgot or never set a password?"; later deliveries send no second invitation. What stays parked is doing it automatically: retry, re-invite on a later delivery, or a visible state for the user. Revisit if the user base grows beyond 2–4 people.
- **Styled invitation and password-reset emails** — Why parked: nice-to-have, outside M-1 (decided 2026-10-06). The templates in `supabase/templates/` are unstyled (a heading, one sentence and a link). When picked up, reuse the styling of MO's own emails rather than designing new styling. Traces to FR-003, FR-005. Email programs can't use the app's Tailwind classes or design tokens, so the styles must be inline. Production templates are pasted by hand into the Supabase dashboard (see `docs/deployment.md#email-settings-and-templates`).
- **mo-web visual consistency pass** — Why parked: nice-to-have, outside M-1 (decided 2026-10-06; narrowed 2026-10-17). The logo, favicons and design tokens already exist (the logo shows on the sign-in page), so what is left is an app-wide pass for a consistent look across pages. Its scope differs from S-09, which only replaces the page at `/` with a sign-in page. When picked up, run it through `/10x-ui` one view at a time. It could also give the styled emails above a shared look.
- **Stale "Keep as recommended" after a re-delivery** — Why parked: nice-to-have, outside the MVP (decided 2026-10-06, from the S-06 review). On a "Next week" page opened before MO re-sends that week, "Keep as recommended" still saves: the plan id survives a re-send, so `confirm_plan` accepts it. What gets saved is MO's latest recommendation, while the open page still shows the old dishes next to "Saved …" until a reload. S-06 then keeps those dishes on later re-sends. It needs a never-saved plan, an open page and a re-send together. A swap on such a page already shows "This plan was updated. Reload to see the latest version." Proposed fix: the page sends the plan's `received_at` (or `mo_run_id`) with confirm, and `confirm_plan` answers `not_found` on a mismatch, so the same reload message shows. That needs a migration (signature change) plus changes to the route, dashboard props, hook, pgTAP and smoke. Traces to FR-010, FR-018.
- **Server-enforced confirmation before a mark deletes ratings** — Why parked: nice-to-have, found in the S-01 PR review (decided 2026-12-20). The page decides whether to ask "Its rating will be deleted", from the ratings it rendered plus those saved on the page since. A rating saved in another tab or device after the page loaded is unknown to it, so marking that meal (or its day) deletes the rating without asking, and undo doesn't bring it back. Ratings saved on the same page, including one still in flight, do ask. Proposed fix: the route takes a `confirm` flag, `set_not_ordered` answers 409 `has_ratings` when it would delete ratings without it, and the page then shows the dialog and sends again. That needs a migration (signature change) plus the route, hook, pgTAP, RPC contract, smoke and docs. Traces to FR-020, US-09.

## Milestone History

- **M-1: Weekly plan loop with memory** (`weekly-plan-loop-with-memory`) — closed 2026-10-09. MO's weekly plan lands in mo-web for invited users, who see recency notes, swap and save the upcoming week, rate recent meals (which also order the options) and browse past weeks; all 13 slices and their foundations done.
- **M-2: Regression safety net** (`regression-safety-net`) — closed 2026-10-17. Migrations, MO delivery, data isolation and the main journey are covered by tests that run locally and in CI, system faults reach Sentry, and the two mid-week dashboard changes shipped; S-01 to S-05 and S-07 to S-13 done, mutation testing (S-06) parked.
- **M-3: Plans match what was ordered and eaten** (`plans-match-orders`) — closed 2026-12-22. A day or a meal can be marked not ordered, a started week the user never saved shows its meals as unknown, and a chosen meal the user didn't have can be marked "Didn't eat"; ratings, recency notes and "All rated" treat each state accordingly; S-01 to S-03 done.

## Done

(`/10x-archive` appends M-3 entries here. Earlier milestones' entries are in this file's git history and in `context/archive/`.)

- **S-01: user can mark a whole day, or a single meal, of a plan as not ordered and undo the mark, also after the plan's first day until a per-day cut-off; a meal marked not ordered asks for no rating, gives no recency note on later plans, and doesn't keep its day from collapsing to "All rated".** — Archived 2026-12-21 → `context/archive/2026-12-18-no-order-day/`. Lesson: —.
- **S-02: user sees a plan that has started and was never saved with its meals shown as unknown, not as their choices, because mo-web doesn't know what was ordered.** — Archived 2026-12-22 → `context/archive/2026-12-21-unknown-unsaved-plans/`. Lesson: —.
- **S-03: user can mark a chosen meal as not eaten, within the rating window, and change or clear the mark; it settles the day for "All rated" and has no other effect on ratings.** — Archived 2026-12-22 → `context/archive/2026-12-22-didnt-eat-mark/`. Lesson: —.
