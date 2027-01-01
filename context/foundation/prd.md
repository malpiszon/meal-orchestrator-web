---
project: "mo-web"
version: 1
status: reviewed
created: 2026-09-23
context_type: greenfield
product_type: web-app
target_scale:
  users: small
  qps: low
  data_volume: small
timeline_budget:
  mvp_weeks: 3
  hard_deadline: null
  after_hours_only: true
---

## Vision & Problem Statement

Meal Orchestrator (MO) runs as a weekly batch job: it pulls the user's food-provider data from file-based config, formats it, sends it to an external AI model for a personalized meal recommendation, and emails the result. It keeps no user-facing record of past recommendations — only ephemeral debug artifacts from each run — so a meal that scored well can be recommended again even after the user is tired of it. The person who feels this is an MO end-user — for the MVP, the requester themselves, using their own MO instance — at the moment they open the weekly email and spot a meal they just had; today there is nothing to consult, so they either eat the repeat or rely on their own memory to catch it.

mo-web exists because MO's current architecture — a stateless weekly batch script — doesn't lend itself to being retrofitted with persistent choice history; building that memory as a separate, loosely-coupled application avoids reshaping MO's internals and lets mo-web's history/dashboard concerns evolve on their own schedule.

## User & Persona

Primary persona: an MO end-user who already receives MO's weekly emailed recommendation. For the MVP, this is a small, personally-known group — the requester, their spouse, and possibly up to two neighbor-testers (roughly 2-4 people), each using their own MO instance and provider data. The requester can explain expectations to each person directly, which is why the invitation-based account creation (see Access Control) is acceptable without broader self-service signup. The system does not hard-code a hard user-count limit: anyone whose email MO has already passed to mo-web can be invited, so the group can grow further without product changes.

No secondary persona for MVP — mo-web has only one type of user (no roles/admin distinction).

## Success Criteria

### Primary

- The end-to-end flow works: MO delivers a recommendation to mo-web, the user (after activating via invitation) sees the recommendation with history context on a dashboard, can swap meals and save the plan (as recommended or with swaps) as many times as they like until the plan's first day, and the plan becomes part of history, feeding the annotations on future weeks, once MO delivers the next week's recommendation.

### Secondary

- The user can browse their full history of past plans, not just the inline "this was in your plan N days ago" context on the current recommendation.

### Guardrails

- mo-web requires zero changes to how MO generates recommendations — only an additional delivery path alongside (not replacing) the existing email.
- If MO's delivery to mo-web fails, MO's existing email delivery still succeeds — mo-web is additive and must never become a point of failure for MO's core function. (A failed save on mo-web's side is acceptable to require manual retry, per the "no additional infrastructure" constraint.)

## User Stories

### US-01: User reviews and saves the upcoming week's plan

- **Given** a logged-in user whose upcoming week's recommendation has been received from MO
- **When** they open the dashboard
- **Then** they see the recommended plan with history annotations (e.g. "this meal was in your plan 6 days ago"), can swap any meal for another available in that week's menu, and save the plan

#### Acceptance Criteria

- Each annotation reflects the most recent earlier occurrence of the meal anywhere in the user's history; meals with no earlier occurrence show no annotation.
- Swapping a meal only offers choices available in the current menu (not arbitrary meals).
- Saving keeps the user's current choices (as recommended or with swaps) and records that the user saved the plan; it does not lock the plan.
- The user can swap and save as many times as they like until the plan's first day; after that the plan can no longer be changed.

### US-02: Known MO user is invited on first delivery

- **Given** MO delivers a weekly recommendation for an email mo-web has not seen before
- **When** mo-web accepts the submission
- **Then** the recommendation is stored under an account for that email, and that email receives an invitation to set a password

#### Acceptance Criteria

- The recommendation is tied to the account matching the submitted email (FR-002).
- There is no signup path that accepts an arbitrary email — the invitation is the only way to get an account.
- A later submission for an email mo-web already knows is stored under the existing account; it does not create a second account.
- Opening an invitation link that has expired or was already used tells the user so at once, before they choose a password, and points them to requesting a new link.

### US-03: Invited user logs in

- **Given** an invited user who has set their password via the invitation
- **When** they log in with email and password
- **Then** they reach their dashboard

#### Acceptance Criteria

- An unauthenticated visitor who opens the dashboard or history is redirected to login.
- A logged-in user sees only their own plans, history, and ratings — never another user's.

### US-04: User resets a forgotten password

- **Given** a user who has set a password but forgotten it
- **When** they request a password reset
- **Then** they receive an emailed reset link that lets them set a new password

#### Acceptance Criteria

- After resetting, the user can log in with the new password.
- Opening a reset link that has expired or was already used tells the user so at once, before they choose a password, and offers to send a new one.

### US-05: User opens the dashboard before the week's recommendation arrives

- **Given** a logged-in user for whom MO has not yet delivered the upcoming week's recommendation
- **When** they open the dashboard
- **Then** they see an explicit "no upcoming plan yet" waiting state

#### Acceptance Criteria

- The dashboard does not show blank content, and does not present an older plan as the upcoming one.

### US-06: A plan becomes history when the next week arrives

- **Given** a user with a week's plan that is either saved (as-is or with swaps) or left unmodified
- **When** MO delivers the following week's recommendation
- **Then** that plan becomes part of history

#### Acceptance Criteria

- An unmodified plan enters history exactly as MO recommended it.
- A saved plan enters history with the user's swaps, and whether the user saved it stays recorded.
- No user action is needed.
- Plans in history feed the history annotations on later upcoming plans (FR-008).

### US-07: MO re-sends a week it already delivered

- **Given** mo-web has already stored a user's recommendation for a given week
- **When** MO delivers a recommendation for the same week again
- **Then** the latest delivery replaces the stored recommendation for that week, unless the week has already started

#### Acceptance Criteria

- Only that week's recommendation is replaced; other weeks and history are unaffected.
- (FR-018) If the user has already saved their plan for that week, their saved choices are kept.
- A changed re-send of a week that has already started (its Monday is today or earlier) is refused, and the stored week stays as it was; an identical re-send changes nothing.

### US-08: User rates recently eaten meals (nice-to-have, FR-013)

- **Given** a logged-in user with meals in their plans dated today or within the previous 7 days
- **When** they rate one of those meals
- **Then** their own rating is stored for that meal, independent of the provider's aggregate rating

#### Acceptance Criteria

- Meals dated after today cannot be rated yet (e.g. Friday's meals on Wednesday).
- Meals dated more than 7 days ago can no longer be rated.
- Rating works regardless of whether the meal's plan is in progress or already in history (e.g. Monday's meals can be rated on Monday before the next plan arrives, and last week's meals after it arrives).
- A meal the user didn't have can be marked "Didn't eat" instead of rated, within the same window; the mark can be changed or cleared, settles the meal's day, and is not a rating (added 2026-12-22).

### US-09: User marks a day or a meal as not ordered (FR-020)

- **Given** a logged-in user with a plan containing a day they didn't order (e.g. travel), or a day where they dropped one meal from the order (e.g. dessert)
- **When** they mark that day, or that one meal, as not ordered
- **Then** mo-web shows it as not ordered instead of a chosen meal, and treats it as having no meal

#### Acceptance Criteria

- A whole day or a single meal can be marked, and the mark can be undone.
- Marks can still be set or undone after the plan's first day, because the provider accepts order changes until about 2 days before each day, so these decisions are also made during the week. The cut-off is the rating window's start: a day or a meal can be marked or unmarked while its date is today minus 7 days or later (Europe/Warsaw); future days always can (Open Question 4).
- Marking a rated meal, or a day with a rated meal, asks for confirmation first, then deletes the rating; undo doesn't restore it.
- A mark never saves the plan: a plan that wasn't saved stays not saved.
- A meal marked not ordered asks for no rating, gives no recency note on later plans, is left out of the nutrition summary, and doesn't keep its day from collapsing to "All rated".

## Functional Requirements

### Ingestion & Accounts

- FR-001: MO can submit a user's weekly recommendation and associated data to mo-web as a structured, machine-readable submission. Priority: must-have
  > Socrates: Counter-argument considered: "the submission format may be too thin — MO's current per-module payload might not carry everything mo-web needs (e.g. a provider-side meal ID)." Resolution: kept; submission-format completeness is already tracked as an Open Question and must be confirmed before/during implementation planning.
- FR-002: mo-web persists each submitted recommendation as data tied to the correct user account, matched by email. Priority: must-have
  > Socrates: No counter-argument; stands as written.
- FR-003: A user whose email is new to mo-web receives an invitation to set a password upon their first submitted recommendation. Priority: must-have
  > Socrates: Counter-argument considered: "this reads as an unsolicited email to someone who never signed up." Resolution: kept; mo-web's actual user base is a small, personally-known group (requester, spouse, up to two neighbor-testers) whom the requester can inform directly before they're invited — this isn't cold outreach to strangers.
- FR-004: User can log in with email + password. Priority: must-have
  > Socrates: Counter-argument considered: "no password-recovery path is defined, and password-only auth is weak for personal dietary data." Resolution: split — added FR-005 (password reset) as must-have, and FR-006 (MFA) as nice-to-have rather than blocking MVP on it.
- FR-005: User can reset a forgotten password via an emailed reset link. Priority: must-have
  > Socrates: Created as a resolution to FR-004's challenge — not independently challenged.
- FR-006: User can enable multi-factor login (mechanism TBD downstream). Priority: nice-to-have
  > Socrates: Created as a resolution to FR-004's challenge — not independently challenged.
  > Update (2027-01-01): opt-in; once turned on, a password alone no longer signs the user in. Passkeys are preferred, authenticator app codes the fallback; to be decided in the plan of roadmap item S-05 (M-4).

### Plan lifecycle (terminology)

A plan moves through three states, clarified during the FR Socrates round and revised after PRD review (2026-09-23) so that every state follows from dates and MO's deliveries alone — no user action and no time-triggered processing is needed: **upcoming** (MO's newest recommendation; it arrives Tue/Wed before its week starts and stays editable until the plan's first day) → **in-progress** (the plan whose days include today; the user is eating through it and its meal choices can no longer be changed; updated 2026-12-18: not-ordered marks, FR-020, still can until their cut-off) → **history** (every plan older than MO's newest delivery, whether or not the user saved it). A plan can already be in history while its later days are still being eaten (e.g. week N after week N+1 arrives on Wednesday) — that is fine, because rating is governed by each meal's own date, not by the plan's state: a meal can be rated on its day or within the following 7 days (7 is a best-guess starting value, to be tuned with use), so e.g. Monday's meals can be rated on Monday even before the next plan arrives, while Friday's meals cannot be rated on Wednesday. Macro/nutritional summaries can apply to the in-progress plan, past history entries, or the upcoming plan (recalculated live as the upcoming plan is edited).

### Weekly Plan

- FR-007: User can view the upcoming week's recommended plan on a dashboard. Priority: must-have
  > Socrates: Counter-argument considered: "if MO's delivery hasn't arrived yet, the dashboard has nothing to show — no defined empty state." Resolution: kept; dashboard shows an explicit "no upcoming plan yet" waiting state rather than blank/stale content. (This challenge surfaced the upcoming/in-progress/history terminology split — see "Plan lifecycle" above.)
- FR-008: mo-web shows contextual history annotations on the upcoming plan (e.g. "this meal was in your plan 6 days ago"). Priority: must-have
  > Socrates: Counter-argument considered: "what counts as 'recent' isn't defined — an arbitrary cutoff could mislead the user." Resolution: kept; annotations always show exact recency (e.g. "6 days ago", "11 weeks ago") rather than a hidden cutoff.
  > Update (2026-09-23): the annotation uses the most recent earlier occurrence of the meal anywhere in the user's history. Cleaning up history is out of MVP scope.
  > Update (2026-10-06, first user feedback): only plans the user saved (FR-010: swapped at least once or kept as recommended) feed annotations. A never-saved plan still becomes history (FR-011), but mo-web can't tell whether its meals were eaten, so it produces no annotation; better no reminder than a false one. This includes earlier days of the upcoming plan itself until it is saved.
  > Update (2026-12-18): a meal marked not ordered (FR-020) gives no annotation either.
  > Update (2026-12-22, change `didnt-eat-mark`): nor does a meal marked "Didn't eat" (FR-013), so the annotation names the last planned day the user didn't mark that way.
- FR-009: User can swap a recommended meal in the upcoming plan for another meal available in that week's menu, until the plan's first day. Priority: must-have
  > Socrates: No counter-argument; stands as written. Context surfaced: MO always validates its output before delivering it, so mo-web receives a complete menu or nothing. "Full menu" = the user's subscribed meal-count (2 for breakfast+lunch, up to 5 for the full suite) × per-meal variants (currently 3, since MO supports one provider) — well-defined by MO's payload, not ambiguous.
- FR-010: User can save the upcoming plan (as-is or with swaps) as many times as they like until the plan's first day; mo-web records whether the user saved the plan. Priority: must-have
  > Socrates: Counter-argument considered: "overlaps with FR-011 (plan moves to history) — unclear what explicit saving adds." Resolution (revised 2026-09-23): kept both, with separate jobs. FR-010 lets the user keep their swaps and records that they confirmed the plan, which is useful to know later. Saving locks nothing: the user can change and re-save the plan until its first day, and only the date stops changes. FR-011 moves a plan into history when the next MO delivery arrives, whether or not the user saved it. No scheduled processing and no separate "finalized" state exist. The provider's own meal-change deadlines are per-provider and are not mirrored (see Non-Goals).
- FR-020: User can mark a whole day, or a single meal, of a plan as not ordered, and undo the mark, also after the plan's first day, while the meal's date is today minus 7 days or later (the rating window's start; future days always can). A meal marked not ordered counts as no meal: it can't be rated, gives no recency annotation and is left out of nutrition summaries. Marking a rated meal deletes its rating after the user confirms, and a mark never saves the plan (FR-010). Priority: must-have
  > Context (2026-12-18, change `no-order-day`): MO has no calendar and always delivers the whole menu, so days the user doesn't order (travel) and meals dropped from an order (dessert after an event's cake) still show as chosen. Seen in the spouse's account as rating prompts and as meals shown as her plan.
  > Update (2026-12-22): only a real rating asks for confirmation; a "Didn't eat" mark (FR-013) is deleted without asking.
- FR-021: A plan that has started and was never saved shows its meals as unknown, not as the user's choices, because mo-web doesn't know what was ordered. Priority: must-have
  > Context (2026-12-18, change `no-order-day`): such weeks were mostly ordered at the provider, just not recorded in mo-web, so they are unknown rather than not ordered; marking them "not ordered" would replace one false record with another. Extends the FR-008 update of 2026-10-06 (no annotations from never-saved plans) to the rest of the pages.
  > Update (2026-12-21, Open Question 5): each meal of such a plan not marked not ordered shows its suggested pick dimmed as "Suggested, not recorded", can't be rated (FR-013) and counts as settled for "All rated" (its days collapse as "Not recorded"); not-ordered marks (FR-020) still work. Ratings already stored on such plans were deleted, so none feeds "Last rated" or the suggested picks. No "I had this" action records what was eaten.

### History

- FR-011: A plan (saved or not) becomes part of history once MO delivers a newer week's recommendation; no user action is needed. Priority: must-have
  > Update (2026-09-23): being in history is not a separate "finalized" state; it follows from a newer delivery existing. Whether the user saved it stays recorded (FR-010), and its meals can still be rated within the rating window (FR-013).
- FR-012: User can browse their full history of past plans. Priority: nice-to-have
  > Socrates: Counter-argument considered: "overlaps with the Secondary success criterion — risk of over-building a full browsing UI." Resolution: kept as nice-to-have, explicitly scoped down for MVP purposes to a simple chronological list — no filtering/search required to satisfy this FR.
- FR-013: User can assign custom ratings to meals from their plans on the meal's own day or within the following 7 days (best-guess starting value, to be tuned), independent of the provider's aggregate ratings. Priority: nice-to-have
  > Socrates: Counter-argument considered: "no consumer for the rating since mo-web → MO integration is out of scope." Resolution: kept — surfaced a real payoff even without MO integration: FR-008's history annotation can be enriched with the user's own past rating (e.g. "last time you ate this meal was 2 weeks ago, scored 6/10"), not just recency. This is a valuable enhancement to FR-008 once FR-013 exists, though not required for FR-008's MVP form.
  > Update (2026-12-18): a meal marked not ordered (FR-020) can't be rated. Update (2026-12-21): neither can the meals of a never-saved started plan (FR-021), as mo-web doesn't know what was ordered (Open Question 5).
  > Update (2026-12-22, change `didnt-eat-mark`): a chosen meal the user didn't have (given away, spoiled) can be marked "Didn't eat", as a sixth choice next to the five ratings. It follows the rating rules (same meals, same window, can be changed or cleared), replaces a rating and is replaced by one, and settles the meal's day; a day with only such meals reads "Not eaten" instead of "All rated". It is not a rating: "Last rated", the suggested picks and the order of the upcoming plan keep using the meal's latest real rating.
- FR-014: User can view a macro/nutritional summary (e.g. salt) for the in-progress week, a past history entry, or the upcoming plan — recalculated live as the upcoming plan is edited. Priority: nice-to-have
  > Socrates: Counter-argument considered: "blocked by data availability — depends on whether MO's payload includes macro data at all." Resolution: kept as nice-to-have; tied to the existing Open Question on payload completeness (see Open Questions).
  > Update (2026-10-17): no longer blocked. The checked MO run carried protein, fat, saturated fat, carbs, sugar, fibre and salt for every meal variant. mo-web stores each supplied nutrition value; the delivery contract permits missing values. Only the screens are missing.
  > Update (2026-12-18): meals marked not ordered (FR-020) are left out of the summary.
- FR-015: User can compare nutritional summaries across weeks (including the upcoming plan). Priority: nice-to-have
  > Socrates: Same data-availability dependency as FR-014. Resolution: kept as nice-to-have, tied to the same Open Question.
  > Update (2026-10-17): see FR-014; the data is available.
- FR-016: mo-web can import prior choices from Meal Orchestrator's historical logs to populate history predating mo-web. Priority: nice-to-have
  > Socrates: Counter-argument considered: "MO's debug artifacts aren't a stable data source — parsing them to populate history could be brittle." Resolution: kept as nice-to-have, but flagged as higher-risk/exploratory — feasibility depends on investigating the actual log format, and this may need reprioritizing once that's known.
  > Update (2026-10-17): not pursued. MO keeps no history from before mo-web (its debug artifacts start on 2026-09-29 and mostly repeat one week, which mo-web already received), and sending older entries would need new development in MO. Revisit only if that is built.

### Duplicate submissions (edge case surfaced at cross-check)

- FR-017: When MO submits data for a week it already sent (meals identical, but LLM-generated scoring/comments may differ), the latest submission overwrites the previously stored recommendation for that week. Priority: must-have
  > Update (2026-09-23): confirmed. Until FR-018 is built, this also overwrites a plan the user has already saved or swapped for that week. FR-018 adds the rules for when overwriting is not allowed.
  > Update (2026-10-06): FR-018 is now built together with FR-017 (S-06), so a re-send no longer overwrites a saved or swapped plan's choices.
  > Update (2026-10-16): the latest submission does not always overwrite. A changed re-send of a week that has already started (its Monday is today or earlier in Europe/Warsaw) is refused, so the week the user is living through never changes; an identical re-send changes nothing. For an upcoming week, a saved plan keeps its choices (FR-018), a never-saved plan and a saved meal whose dish is gone get mo-web's suggested pick (MO's score adjusted by the user's ratings, FR-013) rather than MO's recommendation (see `docs/api.md`, Re-delivery).
- FR-018: If the user has already saved/swapped their plan for that week (FR-010) before a later re-submission arrives, the re-submission does not overwrite the user's saved choices. Priority: nice-to-have
  > Update (2026-10-06): pulled into M-1 with S-06. The new scores and comments are stored; in each meal slot the user's chosen meal is kept when the re-sent week still offers it, otherwise MO's new recommendation is chosen, and the plan stays saved.
  > Update (2026-10-16): where the kept dish is gone, the slot gets mo-web's suggested pick (MO's score adjusted by the user's ratings, FR-013), not MO's recommendation; see FR-017.

### Operations

- FR-019: Operator is notified when a scheduled operational job (e.g. the database keep-alive) or MO's delivery fails. Priority: nice-to-have
  > Originated in F-02 (`supabase-idle-keepalive`) planning (2026-09-25): the keep-alive cron and MO's delivery both fail silently today; alerting is parked as future work rather than built as part of F-02.
  > Update (2026-10-17): met. A failed keep-alive or MO delivery reaches Sentry as an issue, which notifies the operator on Discord and by email, and a missed run of MO itself marks its cron monitor failed (see `docs/deployment.md`, Error monitoring).
  > Update (2026-12-23): still met, but MO no longer uses Sentry. Prometheus, where MO runs, alerts on Discord when its weekly run fails or doesn't start, and MO reports a failed delivery on Discord itself. The keep-alive and mo-web's own delivery faults still reach Sentry.

## Non-Functional Requirements

- A user's data (plans, history, ratings) is visible only to that user — never to other mo-web users, even within the same small trusted group.
- History and plan data is retained indefinitely; there is no automatic deletion or expiry window.
- The dashboard is usable on mobile browsers, since users are expected to check their plan from a phone.
- mo-web accepts MO's weekly submission and serves the dashboard even after a week or more with no user activity; hosting must not become unavailable due to idleness.
  > Added 2026-09-24 after the first deploy: the free Supabase project pauses after ~7 days idle, and MO's weekly cadence sits right at that threshold. How to prevent it (keep-alive job, paid plan) is decided in `infrastructure.md`.

## Business Logic

mo-web helps the user decide which meals to swap in their upcoming plan by surfacing how recently (and, once ratings exist, how well) each recommended meal has appeared in their own history.

The rule consumes two user-facing inputs: the meals in the upcoming plan MO just recommended, and the user's own history of past plans (plus, once implemented, their own ratings of previously-eaten meals). Its output is, per meal in the upcoming plan, a recency fact ("last appeared N days/weeks ago" or no annotation if it hasn't recurred) and, when a rating exists, the user's own score for that meal. The user encounters this inline on the dashboard next to each meal in the upcoming plan — the annotation described in FR-008, enriched by FR-013's ratings once that's built — so the decision to swap or keep a meal is informed by the user's own history rather than made blind.

Three date rules limit what the user can do. A plan's meal choices can be changed only before its first day. A day or a meal can be marked not ordered, or unmarked, while its date is today minus 7 days or later, the start of the rating window; future days always can (FR-020). A meal can be rated only on its own day or within the following 7 days (a best-guess value, to be tuned). No explicit approval step exists: a plan becomes history when a newer one arrives, whether or not the user saved it.

## Access Control

Single flat user type; no roles, no admin/member distinction.

Account creation is invitation-driven, not self-service: when MO submits data for an email mo-web has not seen before, mo-web sends that email an invitation to set a password. There is no signup form that accepts an arbitrary email — the only way in is to already be a known MO user whose data has been submitted at least once. Once a password is set, the user logs in with email + password on subsequent visits.

Unauthenticated visitors are redirected to login; the dashboard and history are gated behind authentication.

## Non-Goals

- No AI/LLM use in mo-web — generating and re-ranking recommendations remains MO's responsibility; mo-web only surfaces history/recency/rating context for the user's own swap decision.
- No integration with the food provider's panel — neither mo-web nor MO will connect to it to detect actually-selected or eaten meals.
- No additional infrastructure between MO and mo-web for the MVP (no intermediary delivery layer) — a failed delivery from MO to mo-web is handled by manual retry, not automatic retry.
- No roles or admin features — every mo-web user is the same flat type; no team/shared-workspace concept.
- No mo-web → Meal Orchestrator integration — mo-web will not send user decisions or ratings back to MO; using history directly in MO's automatic selection is explicitly future work, not MVP scope.
- No detection of whether a planned meal was actually eaten, or eaten on a different day — history tracks the user's planned choices, not consumption, with one exception: a meal the user marks "Didn't eat" (FR-013) gives no recency note. That mark and the not-ordered mark (FR-020) are the user's own records, not detection of what was eaten (updated 2026-12-22).
- No mirroring of each provider's own meal-change deadlines — mo-web stops meal swaps once a plan's first day arrives, and not-ordered marks at their own per-day cut-off (FR-020; updated 2026-12-18). Providers have their own, differing rules, and the user still applies their swaps within those rules.
- No custom domain for the MVP — mo-web stays on `mo-web.malpiszon.workers.dev`. Considered and rejected 2026-09-24 as out of MVP scope: serving it on a `malpiszon.net` subdomain would require moving the whole `malpiszon.net` DNS zone from AWS Route 53 to Cloudflare.

## Open Questions

Questions 1-3 were answered by 2026-10-17, 6 on 2026-12-19, 4 on 2026-12-20 and 5 on 2026-12-21:

1. **Payload completeness (provider-side meal ID).** Answered: MO sends `provider_meal_id` for every variant, and the contract in `docs/mo-delivery-contract.md` is implemented on both sides.
2. **Macro/nutritional data in MO's payload.** Answered: the checked MO run sent all seven values for every variant (see FR-014). The delivery contract permits missing values, and mo-web stores each supplied value.
3. **Format of MO's historical debug-artifact logs.** Answered: parseable, but they hold no history from before mo-web, so FR-016 is not pursued.
4. **Cut-off for not-ordered marks (FR-020).** The provider accepts order changes until about 2 days before each day, but provider deadlines aren't mirrored. Until when can a day or a meal be marked or unmarked: until the day itself, or later as a correction (e.g. within the rating window)? Answered (2026-12-20): within the rating window. A day or a meal can be marked or unmarked while its date is today minus 7 days or later (Europe/Warsaw), so a mark can still correct a recent day; future days always can, and older days are locked.
5. **Never-saved started plans (FR-021).** Those weeks were mostly ordered, and ratings feed the suggested picks. Do their suggested picks keep rating prompts, or show none? Do they count in the nutrition summary and toward "All rated"? Answered (2026-12-21): no rating prompts; their meals can't be rated and count as settled for "All rated" (see FR-021). The nutrition part is moot until a summary exists (FR-014, parked).
6. **Overlap with the parked "Didn't eat" mark.** Its "cancelled" case is covered by FR-020. Does the rest (given away, spoiled) stay parked, or join the same milestone? Answered (2026-12-19): it joins the same milestone, as roadmap item S-03.
