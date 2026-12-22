# Pages and API

What each page shows and what each route does. Dates and cut-offs are always in Europe/Warsaw.

## Pages

| Page                    | Access    | Shows                                                                                                                                             |
| ----------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/`                     | anyone    | Redirects to `/dashboard` when signed in, otherwise to `/auth/signin`                                                                             |
| `/auth/signin`          | anyone    | Sign-in form under the logo, with a "Forgot or never set a password?" link; signed in, redirects to `/dashboard`; fixed error messages only       |
| `/auth/forgot-password` | anyone    | Asks for an email and sends a link to set a new password; answers the same whether or not the account exists; fixed error messages only           |
| `/auth/set-password`    | anyone    | Where invitation and password-reset emails link (`?token_hash=…&type=invite` or `recovery`): a password form (8+ characters); saving signs in     |
| `/dashboard`            | protected | "Next week" (the upcoming plan, editable) and "This week" (the current plan, with ratings and not-ordered marks; fully rated days collapsed) tabs |
| `/history`              | protected | Past weeks, newest first                                                                                                                          |
| `/history/<id>`         | protected | One past week, with ratings and not-ordered marks                                                                                                 |

Protected pages redirect anonymous visitors to `/auth/signin`, and to `/auth/signin?error=session_unavailable` ("We couldn't check your sign-in. Try again in a moment.") when Supabase Auth can't check the session: an outage (reported to Sentry) or a rate limit (only logged). The list is `PROTECTED_ROUTES` in `src/middleware.ts`. The JSON routes below that use a cookie session are deliberately not in it: they answer 401 themselves instead of redirecting.

## Accounts and email links

There is no public sign-up: accounts come only from MO deliveries. The first MO delivery for an unknown email creates the account (unconfirmed, `app_metadata.provisioned_by = "mo-delivery"`) and normally sends it an invitation (Supabase Admin API `inviteUserByEmail`). Later deliveries send no second invitation. If the invitation fails for any reason (the email rate limit, a mail error, a transient Auth error), the delivery still creates the account without an invitation, stores the week and returns 200 with `invitation_sent: false`; the failure is reported to Sentry as a warning (`mo_delivery.invite`), and the user can get a password through "Forgot or never set a password?" on the sign-in page. Only the delivery that created the account carries the flag: if it still fails after creating the account and MO's retry succeeds, the retry has no `invitation_sent`, so the Sentry warning is the record to rely on. If no account can be created at all, the delivery returns 500 `storage_failed` and stores nothing (503 `not_configured` when Auth rejects the service-role key).

| Route                            | Effect                                                                                                                      |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/auth/signin`          | Form post; signs in and redirects to `/dashboard`, or back to `/auth/signin?error=<code>`                                   |
| `POST /api/auth/signout`         | Signs out and redirects to `/`                                                                                              |
| `POST /api/auth/forgot-password` | Form post; sends a reset email and redirects to `/auth/forgot-password?sent=1` (for unknown emails too), or `?error=<code>` |
| `POST /api/auth/set-password`    | Form post from `/auth/set-password`; verifies the emailed token, saves the password and signs in on `/dashboard`            |
| `GET /api/auth/confirm`          | Forwards old-style invitation and reset links, unverified, to `/auth/set-password`; it verifies nothing itself              |

**Single-use tokens are used only on the form post.** Opening a link never uses its token, so mail scanners that prefetch links can't burn it, and nobody can be signed in by a link they merely opened. A too-short password is refused before the token is used, with the link still usable.

**Dead links show at once.** Opening a used, replaced (a newer link of the same kind was sent), made-up or expired link, or one without a token, shows "This link is invalid or has expired" and "Ask for a new link" instead of the form. A link that dies while the form is open ends, on posting, on `/auth/forgot-password` with the same message. Only a dead link gets that message: if Supabase Auth can't verify the link because of a fault (an outage, an unexpected error), posting brings the user back to the form with the same link and "Couldn't check your link. Try again in a moment.", and the fault is reported to Sentry.

**A failed reset email still says sent.** `POST /api/auth/forgot-password` answers `?sent=1` even when Supabase can't send the email, so the page never reveals which accounts exist; the failure is reported to Sentry (a rate limit is only logged).

**Retry after a refused password.** If Supabase refuses the password after the token was used (for example the current password again), the user keeps the session and, for 10 minutes, can retry on `/auth/set-password` without a token (the `mo-password-retry` cookie). A signed-in session alone can't change the password. If Supabase Auth can't check the session during that retry (an outage or a rate limit), the page shows "Couldn't check your link. Try again in a moment." with "Ask for a new link" and no form; a reload after the outage brings the form back while the cookie lasts.

**How the page checks a link.** The `auth_link_is_valid` Postgres function, called with the service-role key, mirrors Supabase Auth's own rule (GoTrue v2.197.0): the token must have a row in `auth.one_time_tokens` and must have been sent less than an hour ago (`AUTH_LINK_LIFETIME_SECONDS` in `src/lib/set-password.ts`, equal to `otp_expiry` in `supabase/config.toml`). It reads the Supabase-managed tables `auth.one_time_tokens` and `auth.users`. It fails open: if it can't run (service-role key missing, database error, 2 s timeout), the page shows the form and the post decides. A database error or timeout is reported to Sentry as a warning (`auth.link_check`); a missing key is reported once as `supabase.config`. See the [known risks](deployment.md#known-risks) for what a Supabase upgrade can break.

The email templates live in `supabase/templates/` and are wired up in `supabase/config.toml`. Local Supabase reads them only at start, so restart it (`npx supabase stop && npx supabase start`) after changing them. Local emails are not sent; they land in Mailpit at `http://127.0.0.1:54324`. Production templates are pasted by hand, see [deployment](deployment.md#email-settings-and-templates).

## MO delivery

`POST /api/mo/deliveries` is how Meal Orchestrator (MO) delivers a user's weekly plan: the week's full menu with every option's score. It is machine-to-machine: no cookie session, the middleware skips it, and it must never be added to `PROTECTED_ROUTES`.

- **Auth:** `Authorization: Bearer <MO_INGEST_TOKEN>`. A missing or wrong token returns 401.
- **Body:** payload v1, defined by `moDeliverySchema` in `src/lib/mo-delivery.ts`. A sample is in `scripts/fixtures/mo-delivery.sample.json`.
- **Storage:** one call to the `ingest_weekly_plan` Postgres function through a service-role client. An unknown email first becomes an account, with an invitation (see above).
- **Re-sending a week:** an identical body (same JSON content, `run_id` included) changes nothing. A changed body for an upcoming week replaces its options (see [re-delivery](#re-delivery)). A changed body for a week that has started (its Monday is today or earlier) is refused with 409 `week_started`, so "This week" never changes. A first delivery of a week that has started is stored.
- **Responses:** 200 `{"plan_id","week_start","account_created","invitation_sent"}`, with `invitation_sent` only when `account_created` is `true` (`false` when the invitation failed, see above); 400 `invalid_payload` with the validation issues; 401 `unauthorized`; 409 `week_started`; 413 `payload_too_large` over 256 KiB; 500 `storage_failed` when the week can't be stored (`mo_delivery.ingest`; a `warning` when PostgREST still rejects the call with `PGRST303 JWT issued at future` after 2 in-request retries) or the account can't be created (`mo_delivery.provision`), logged and reported to Sentry; 503 `not_configured` when `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` or `MO_INGEST_TOKEN` is missing, or when the database or Auth rejects the service-role key (reported as `mo_delivery.config`).

The full contract for the MO side, with what MO should retry, is [`mo-delivery-contract.md`](mo-delivery-contract.md). To try it against `npm run dev` (rewrite the email to a local user's, or a new one to see provisioning):

```bash
curl -i http://localhost:4321/api/mo/deliveries \
  -H "Authorization: Bearer $MO_INGEST_TOKEN" \
  -H "Content-Type: application/json" \
  --data @scripts/fixtures/mo-delivery.sample.json
```

The sample's week is in the past; the [dev walkthrough](dev-walkthrough.md) moves it to an upcoming week.

## Weeks on the dashboard and in history

- **"Next week"** is the nearest week whose Monday is after today. A later delivered week is stored but shown only once the nearer one has started. Without one, the tab shows "No upcoming plan yet".
- **"This week"** is the week whose Monday is today or up to 6 days earlier. Its choices can't change; its meals can still be [rated](#ratings) (unless the week is unknown) and marked [not ordered](#not-ordered).
- **Unknown weeks:** a week that has started and was never saved (a plan nobody saved by Sunday, or a week first delivered after it started) is unknown: mo-web doesn't know what was ordered. Each meal not marked not ordered shows its suggested pick dimmed, with "Suggested, not recorded" and no faces; "This week" then shows "Not saved: suggested picks" under the dates. A saved week shows no status there.
- **Default tab:** the dashboard opens "This week" once "Next week" is saved and this week has a plan; otherwise it opens "Next week" when there is one. The choice is made when the page opens, so saving on the open page stays on "Next week", and a re-delivered saved week (it stays saved) still opens "This week". The tabs keep the open one in the URL (`?tab=current` or `?tab=upcoming`), and the page opens that tab when its week has a plan, so a reload stays on it.
- **History:** a week is past once its `week_start` is today minus 7 days or earlier. `/history` lists past weeks with "Saved" or "Not saved" ("No past plans yet" when there are none). `/history/<id>` shows "Saved <time>" or "Not saved: suggested picks", and answers 404 "Plan not found" for an id that isn't a UUID, an unknown plan, someone else's plan, and the current or an upcoming week.
- If the plans can't be loaded (a database error), the dashboard and both history pages answer 503 with "Couldn't load your plan" or "Couldn't load your history", and the fault is reported to Sentry. Right after sign-in, PostgREST can reject the new session once with `PGRST303 JWT issued at future`; the plan services and MO deliveries (`ingest_weekly_plan`) retry that error and log `… PGRST303 JWT issued at future, retry n/2 …`.

## Swapping and saving the upcoming plan

"Next week" lists every option of every meal slot, best first:

- **Order:** MO's score adjusted by the user's rating of the meal (the one "Last rated" shows, see [ratings](#ratings)). A meal rated 5/5 comes first and one rated 1/5 last, MO's score ordering each group. In between, 4/5 adds 2 to MO's score, 2/5 takes 2 off, and 3/5 or no rating keeps it. Ties go to the higher MO score, then to the menu's order.
- **Star:** the first option, and any option tied with it on both scores.
- **Selection:** the user's choice. Until they swap, it is the suggested pick: the first option.
- **Status line:** "Not saved yet" or "Saved <time>", plus "Editable until <Sunday before the week>".

Tapping another option saves it immediately; a plan nobody swapped can be saved as it is with "Keep these picks".

| Route                     | Body                   | Effect                                                 |
| ------------------------- | ---------------------- | ------------------------------------------------------ |
| `POST /api/plans/choose`  | `{ planId, optionId }` | Makes the option the chosen one of its slot, and saves |
| `POST /api/plans/confirm` | `{ planId }`           | Saves the plan as it is, without changing any choice   |

- **Responses:** 200 `{"saved_at","recency"}`, where `recency` maps option ids to the date the meal was last chosen earlier (`null` if that re-read failed; the save still stands); 400 `invalid_request` with the validation issues; 401 `unauthorized`; 404 `not_found` (no such option or plan, or someone else's); 409 `plan_locked`; 413 `payload_too_large` over 4 KiB; 500 `save_failed`; 503 `not_configured`.
- **Cut-off:** a plan can be changed while its `week_start` is after today, so until Sunday 23:59 before the week starts. From Monday 00:00 any save is answered 409. The `choose_plan_option` and `confirm_plan` Postgres functions enforce this and the ownership check, so a stale page can't bypass it.

### Re-delivery

When MO re-sends an upcoming week with changes:

- The week's options are replaced.
- A plan that was never saved follows the new delivery's suggested picks and stays "Not saved yet".
- A saved plan keeps each chosen dish that the new delivery still offers in the same meal, and stays saved. Where the dish is gone, the suggested pick is chosen.
- [Not-ordered marks](#not-ordered) are kept.
- On a page opened before the re-send, a swap no longer works (the option ids are new): the tap shows "This plan was updated. Reload to see the latest version." "Keep these picks" is not caught: it still saves, with the new delivery's choices.

### Recency notes

An option whose meal was chosen earlier shows a note such as "In your plan 7 days earlier (Mon 12 Oct)". Notes count only the meals chosen in saved plans: a plan counts once it is saved (swapped, or kept with "Keep these picks"), and from that moment on, including its own earlier days. Plans never saved, plans delivered too late to edit, the upcoming plan's own earlier days until it is saved, meals marked [not ordered](#not-ordered) and meals marked ["Didn't eat"](#ratings) give no notes: a meal eaten on 5 October, marked "Didn't eat" on 12 October and offered on 19 October shows "In your plan 14 days earlier". Meals are matched by (`provider`, `provider_meal_id`), never by name.

## Ratings

Under each chosen meal from today and the previous 7 days (today minus 7 days to today, both included), "This week" and `/history/<id>` show "How was it?" and five faces: 🤢 Never again, 😕 Meh, 😐 Fine, 🙂 Tasty, 😋 Chef's kiss. Tapping a face saves it at once; tapping another changes it, and tapping the pressed face again clears it.

After the faces, behind a divider, a sixth button (cutlery in a "no" sign) marks the meal "Didn't eat": it was ordered but not had (given away, spoiled). A meal holds either a rating or the mark: the button replaces a rating without asking, a face replaces the mark, and tapping the pressed button clears it. While the mark is set, "How was it?" reads "Didn't eat". The mark follows the rules for rating below, but it is not a rating: "Last rated", the order of "Next week" and the suggested picks skip it and keep using the meal's latest real rating, and the meal gives no [recency note](#recency-notes) for that day.

- Only the chosen meal of a saved week, in a slot not marked [not ordered](#not-ordered), can be rated, and no meal before its day. Meals of an [unknown week](#weeks-on-the-dashboard-and-in-history) can't be rated and hold no rating.
- Outside that window a stored rating or mark is shown read-only (for example "😋 Chef's kiss" or "Didn't eat"), and other meals show no faces.
- On "This week", a day whose meals all have a rating, are marked "Didn't eat" or not ordered, or are unknown opens collapsed to one line, the day and "All rated" (a day with every meal marked not ordered shows "Not ordered" instead, a day of unknown meals, with or without not-ordered ones, "Not recorded", and a day of "Didn't eat" meals, with or without not-ordered ones, "Not eaten"); tapping it opens the day, with its faces where there are any, so ratings and marks can still be changed or cleared. The day collapses the next time the page is loaded, not right after its last rating or mark. `/history/<id>` shows every day open.
- On "Next week", an option whose meal was rated on an earlier day shows "Last rated 😋 Chef's kiss". It is the rating of the latest earlier day the meal was rated on, not the latest tap; as only saved weeks hold ratings, it comes only from them. The same rating orders the slot and decides its suggested pick.
- **Late ratings:** rating a meal, clearing its rating or marking it "Didn't eat" re-picks every upcoming week of the user that isn't saved and offers that meal, so its suggested picks follow the change. Saved plans and weeks that have started are never re-picked. An open "Next week" tab shows the new picks only after a reload; until then "Keep these picks", or a swap of another slot, saves the re-picked choices, not the ones shown.

| Route               | Body                                                      | Effect                                                                                                 |
| ------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `POST /api/ratings` | `{ optionId, rating }` (`1`-`5`, `"not_eaten"` or `null`) | Rates the meal, marks it "Didn't eat" with `rating: "not_eaten"`, or clears either with `rating: null` |

- **Responses:** 200 `{"rating"}` (the stored rating, `"not_eaten"`, or `null` after a clear); 400 `invalid_request` with the validation issues (for example a rating of 6 or another string); 401 `unauthorized`; 404 `not_found` (no such option, or someone else's); 409 `not_rateable` (not the chosen option of its slot, its week is unknown, its slot is marked not ordered, or its day is outside the window); 413 `payload_too_large` over 4 KiB; 500 `save_failed`; 503 `not_configured`.
- The `rate_meal` Postgres function (ratings and clearing) and `mark_not_eaten` (the mark) enforce the same checks: the owner, the chosen option, the saved week, the not-ordered mark and the window. Both write `meal_ratings`, where a row is either a rating or a mark. `get_plan_ratings` gives the "Next week" ratings. If the ratings can't be loaded, the dashboard shows the plan without them, logs `dashboard.ratings_load failed: …` and reports a warning to Sentry.

## Not ordered

A whole day, or a single meal, of a plan can be marked as not ordered (for example a day away, or a dessert dropped from the order), and the mark undone. A marked meal counts as no meal: it asks for no rating and can't be rated, gives no [recency note](#recency-notes), and counts as settled for "All rated". Marks work the same on [unknown weeks](#weeks-on-the-dashboard-and-in-history).

- **Controls:** on "Next week", "This week" and `/history/<id>`, each day has a "…" menu with "Day not ordered" and "<Meal> not ordered" for each meal not marked yet. A marked meal shows only its meal type, "Not ordered" and "Undo": no dish, score, faces or other options. A day with every meal marked shows as one compact line, the day, "Not ordered" and "Undo". "Undo" on a meal brings back its chosen dish (on an unsaved upcoming week, its current suggested pick, as a re-pick or a re-send may have changed it; on an unknown week, its suggested pick with "Suggested, not recorded"); "Undo" on a day unmarks every meal of it, including meals marked one by one.
- **Cut-off:** a meal or a day can be marked or unmarked while its date is today minus 7 days or later, the start of the [rating](#ratings) window; upcoming and future days always can. Older days show no menu and no "Undo". A page left open past the cut-off gets 409 `mark_locked` and shows "This day can no longer be changed."
- **Ratings:** marking deletes every rating in the marked meals; undo doesn't restore it. When a rating would be deleted, the page asks first ("Mark lunch as not ordered? Its rating will be deleted." or, for a day, "Mark the day as not ordered? The ratings of its meals will be deleted."), counting ratings saved on the page since it was loaded; cancelling changes nothing. A "Didn't eat" mark is deleted too, but without asking, and undo doesn't restore it either. A deleted rating re-picks the user's unsaved upcoming weeks, as clearing it does (see [late ratings](#ratings)).
- **Saving:** a mark changes neither the plan's choices nor whether it is saved: the status line keeps "Not saved yet" or "Saved <time>".
- **After a mark:** "This week" and `/history/<id>` reload the page; the dashboard reopens the same tab (`?tab=`). "Next week" updates in place; on a saved week, its [recency notes](#recency-notes) catch up with the mark on the next swap or reload.
- **Re-sends:** a mark belongs to the day and meal type, not to the dish, so a [re-delivery](#re-delivery) keeps it. A mark on a meal a re-send dropped stays stored and shows again when a later re-send brings that meal back. While it is gone, undoing that one meal answers 404 `not_found` (the page shows "This plan was updated. Reload to see the latest version."), and undoing the whole day removes it while the plan still offers a meal on that day.

| Route                         | Body                                      | Effect                                                                                                          |
| ----------------------------- | ----------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `POST /api/plans/not-ordered` | `{ planId, date, mealType?, notOrdered }` | Marks (`notOrdered: true`) or unmarks the meal `mealType` of `date`; without `mealType`, every meal of that day |

- **Body:** `date` is `YYYY-MM-DD`; `mealType` is one of `breakfast`, `second_breakfast`, `lunch`, `tea`, `dinner`, `snack`; `notOrdered` is required.
- **Responses:** 200 `{"not_ordered","slots"}`, where `not_ordered` is the requested state and `slots` the number of meals the call applied to, in both directions: for a day, the number of meals the plan offers that day, not the number of marks added or removed; 400 `invalid_request` with the validation issues; 401 `unauthorized`; 404 `not_found` (no such plan, someone else's, or the plan offers no meal on that date or of that meal type); 409 `mark_locked` (the date is before today minus 7 days); 413 `payload_too_large` over 4 KiB; 500 `save_failed` (reported to Sentry as `plan_mark.write`); 503 `not_configured`.
- The `set_not_ordered` Postgres function enforces the ownership check, the offered meals and the cut-off, deletes the ratings and re-picks; marks are stored in `plan_not_ordered_slots`, which users can only read, and only their own.
