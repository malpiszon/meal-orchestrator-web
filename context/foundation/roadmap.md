---
project: mo-web
version: 1
status: draft
created: 2026-10-10
updated: 2027-01-01
prd_version: 1
main_goal: quality
top_blocker: time
milestone_id: stronger-sign-in
milestone_seq: 4
milestone_status: open
tracker: github-issues
gh_milestone: "M-4: Stronger sign-in"
---

# Roadmap: mo-web

> Derived from the user's description (2027-01-01, scope anchors below) + `context/foundation/prd.md` (FR-006) + auto-researched codebase baseline.
> Edit-in-place; the next milestone continues this file. Archive only when an independent roadmap replaces it.
> Slices below are listed in dependency order. The "At a glance" table is the index.

## Milestone

**M-4: Stronger sign-in** — Status: open

- **Intent:** accounts hold up against automated sign-in attempts and weak passwords, users hear about changes to their account's security, and they can turn on multi-factor sign-in. The secrets that deploy the app get the same care.
- **Source materials:** user description (anchors below), based on Supabase's Auth security guidance; `context/foundation/prd.md` (v1) for FR-006.
- **Done when:** S-01 to S-06 are `done`.
- **Scope anchors:**
  - MS-01: CAPTCHA on sign-in and password reset, plus headers that stop other sites from embedding the pages.
  - MS-02: passwords known from data breaches are refused when a password is set.
  - MS-03: Auth rate limits count per visitor.
  - MS-04: users get an email when their password or a sign-in method changes.
  - MS-05: opt-in multi-factor sign-in (FR-006): once a user turns it on, a password alone no longer signs them in. Passkeys are preferred, authenticator app codes (TOTP) are the fallback.
  - MS-06: the secrets that deploy the app are available only to deploys from `master` (added by the user, 2027-01-01).

## Vision recap

Meal Orchestrator (MO) emails a weekly meal recommendation; mo-web receives that week, keeps each user's plan history, shows when each meal last appeared, and lets the user swap, save and rate meals. That history is personal and visible only to its owner, so the sign-in protects everything else. M-1 to M-3 built the loop, made it hard to break and made it honest; M-4 strengthens the way in.

## North star

**S-01: the user can sign in and ask for a password reset through forms that automated clients can't use** — the north star is the smallest item whose success proves the milestone works, so it goes first. Automated password guessing is the most common attack on a login page, and this stops it where it starts.

## At a glance

| ID   | Change ID                  | Outcome (user can …)                                                                                  | Prerequisites | PRD refs              | Status   |
| ---- | -------------------------- | ----------------------------------------------------------------------------------------------------- | ------------- | --------------------- | -------- |
| S-01 | bot-protected-sign-in      | sign in and ask for a password reset through forms that automated clients can't use                   | —             | MS-01, FR-004, FR-005 | ready    |
| S-02 | leaked-password-check      | set only a password that isn't in a known data breach, and learn why one is refused                   | —             | MS-02, FR-003, FR-005 | ready    |
| S-03 | per-visitor-auth-limits    | sign in as usual whatever other visitors do, because Auth limits count per visitor                    | —             | MS-03, FR-004         | ready    |
| S-04 | account-security-emails    | learn by email that their password or a sign-in method changed                                        | —             | MS-04, FR-005         | ready    |
| S-05 | multi-factor-sign-in       | turn on multi-factor sign-in, after which a password alone no longer signs them in                    | S-01          | MS-05, FR-006         | proposed |
| S-06 | deploy-secrets-environment | (operator) deploy from `master` as before, with the deploy secrets out of reach of every other branch | —             | MS-06                 | ready    |

## Baseline

What's already in place in the codebase as of `2027-01-01` (auto-researched). No foundations are needed.

- **Frontend:** present — `src/pages/auth/` and `src/components/auth/` (sign-in, forgot password, set password).
- **Backend / API:** present — `src/pages/api/auth/`; every Auth call is made on the server, none in the browser.
- **Data:** present — row-level security on every table, with the exposed surface pinned by `supabase/tests/exposed_surface.test.sql`.
- **Auth:** present — email and password, invitation-only, public sign-up off; no passkeys.
- **Deploy / infra:** present — Cloudflare Workers; CI deploys on merge. Hosted Auth settings are set by hand (`docs/deployment.md`).
- **Observability:** present — Auth faults and rate limits are told apart and reported or logged (`src/lib/auth-errors.ts`).

## Foundations

None: every layer M-4 touches is present.

## Slices

### S-01: Bot-protected sign-in and password reset (north star)

- **Outcome:** user can sign in and ask for a password reset through forms that automated clients can't use.
- **Change ID:** bot-protected-sign-in
- **PRD refs:** MS-01, FR-004, FR-005
- **Prerequisites:** —
- **Parallel with:** S-02, S-03, S-04, S-06
- **Blockers:** —
- **Unknowns:**
  - Which Auth calls does Supabase check once CAPTCHA is on, and do MO's invitations (admin API) skip it? — Owner: this item's `/10x-plan`. Block: no.
  - How do the smoke, e2e and post-deploy checks sign in with CAPTCHA on? — Owner: this item's `/10x-plan`. Block: no.
- **Risk:** turning on the Supabase setting before the forms send a token stops every sign-in, so the order of deploy and setting is the main thing to get right. Goes first because it covers the most common automated attack and S-05 changes the same page. Includes response headers that stop other sites from embedding the pages.
- **Status:** ready

### S-02: Leaked-password check

- **Outcome:** user can set only a password that isn't in a known data breach, and learn why one is refused.
- **Change ID:** leaked-password-check
- **PRD refs:** MS-02, FR-003, FR-005
- **Prerequisites:** —
- **Parallel with:** S-01, S-03, S-04, S-05, S-06
- **Blockers:** —
- **Unknowns:**
  - If the breach service doesn't answer, is the password accepted or refused? — Owner: this item's `/10x-plan`. Block: no.
  - Are existing passwords checked too, e.g. at sign-in? — Owner: this item's `/10x-plan`. Block: no.
- **Risk:** adds an outside service to the set-password step, which must not use up the emailed link when a password is refused. The password itself must never leave the app.
- **Status:** ready

### S-03: Auth limits per visitor

- **Outcome:** user can sign in as usual whatever other visitors do, because Auth limits count per visitor.
- **Change ID:** per-visitor-auth-limits
- **PRD refs:** MS-03, FR-004
- **Prerequisites:** —
- **Parallel with:** S-01, S-02, S-04, S-05, S-06
- **Blockers:** —
- **Unknowns:**
  - Which visitor address does Supabase Auth count today, and which key type does passing the visitor's address need? — Owner: this item's `/10x-plan`. Block: no.
- **Risk:** may replace the server key that MO deliveries also use, so a mistake can stop deliveries as well as sign-in; kept apart from S-01 so each can be rolled back alone.
- **Status:** ready

### S-04: Account security emails

- **Outcome:** user can learn by email that their password or a sign-in method changed.
- **Change ID:** account-security-emails
- **PRD refs:** MS-04, FR-005
- **Prerequisites:** —
- **Parallel with:** S-01, S-02, S-03, S-05, S-06
- **Blockers:** —
- **Unknowns:**
  - Which notifications does Supabase send itself, and does one cover the method S-05 adds? — Owner: this item's `/10x-plan`. Block: no.
- **Risk:** production templates are set by hand, so the repo and production can drift apart. Plain templates are enough; styled emails stay parked.
- **Status:** ready

### S-05: Multi-factor sign-in

- **Outcome:** user can turn on multi-factor sign-in, after which a password alone no longer signs them in.
- **Change ID:** multi-factor-sign-in
- **PRD refs:** MS-05, FR-006
- **Prerequisites:** S-01
- **Parallel with:** S-02, S-03, S-04, S-06
- **Blockers:** —
- **Unknowns:**
  - Passkey or authenticator app codes? Passkeys are preferred (a passkey with the device's own fingerprint, face or PIN check is two factors in one step), if Supabase can refuse a password-only sign-in for such an account and its passkey support is stable enough (experimental on 2027-01-01). Otherwise authenticator app codes. — Owner: this item's `/10x-plan`. Block: no.
  - How does a user who lost the device get back in, without the password-reset email becoming a way around the second factor? — Owner: this item's `/10x-plan`. Block: no.
- **Risk:** the rule must hold for the data as well as the sign-in page, or a password-only session still gets through. Goes last because it changes the page S-01 changes, and a mistake can lock users out.
- **Status:** proposed

### S-06: Deploy secrets limited to `master`

- **Outcome:** user (the operator) can deploy by merging to `master` as before, while the deploy secrets are out of reach of workflows on every other branch.
- **Change ID:** deploy-secrets-environment
- **PRD refs:** MS-06
- **Prerequisites:** —
- **Parallel with:** S-01, S-02, S-03, S-04, S-05
- **Blockers:** the operator has to create a new deploy token and supply the other secret values again, as GitHub can't show them.
- **Unknowns:**
  - Does a Cloudflare token limited to this one Worker (role Editor, which can deploy but not delete) cover everything the deploy does, including the Cron Trigger? — Owner: this item's `/10x-plan`. Block: no.
- **Risk:** the order matters twice. The GitHub environment and its branch limit must exist before the workflow names it, or GitHub creates one without the limit. The old repository-level secrets must be gone before the confirming deploy, or a wrong set-up falls back to them and still passes. Secrets that pull-request checks use stay where they are, and the deploy still waits for all checks.
- **Status:** ready

## Backlog Handoff

| Roadmap ID | Issue                                                                 | Change ID                  | Suggested issue title                           | Ready for `/10x-plan` | Notes                                      |
| ---------- | --------------------------------------------------------------------- | -------------------------- | ----------------------------------------------- | --------------------- | ------------------------------------------ |
| S-01       | [#278](https://github.com/malpiszon/meal-orchestrator-web/issues/278) | bot-protected-sign-in      | Protect sign-in and password reset from bots    | yes                   | Run `/10x-plan bot-protected-sign-in`      |
| S-02       | [#279](https://github.com/malpiszon/meal-orchestrator-web/issues/279) | leaked-password-check      | Refuse passwords known from data breaches       | yes                   | Run `/10x-plan leaked-password-check`      |
| S-03       | [#280](https://github.com/malpiszon/meal-orchestrator-web/issues/280) | per-visitor-auth-limits    | Count sign-in limits per visitor                | yes                   | Run `/10x-plan per-visitor-auth-limits`    |
| S-04       | [#281](https://github.com/malpiszon/meal-orchestrator-web/issues/281) | account-security-emails    | Email users when their account security changes | yes                   | Run `/10x-plan account-security-emails`    |
| S-05       | [#282](https://github.com/malpiszon/meal-orchestrator-web/issues/282) | multi-factor-sign-in       | Let users turn on multi-factor sign-in          | no                    | After S-01                                 |
| S-06       | [#283](https://github.com/malpiszon/meal-orchestrator-web/issues/283) | deploy-secrets-environment | Limit deploy secrets to deploys from `master`   | yes                   | Run `/10x-plan deploy-secrets-environment` |

## Open Roadmap Questions

None roadmap-wide; the open points are per-slice unknowns.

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

(`/10x-archive` appends M-4 entries here. Earlier milestones' entries are in this file's git history and in `context/archive/`.)
