# Dev walkthrough: the app as a delivered user sees it

**Local development only** (`npm run dev` against local Supabase). The account is created by a delivery, as in production, and the delivery also sends it an invitation. The real path is to open that invitation in Mailpit (`http://127.0.0.1:54324`) and set a password on the page it links to; step 2 is a shortcut for local testing (local Supabase sends at most 2 auth emails per hour). In production, accounts get their password only through the invitation; there are no manual accounts or test deliveries there.

The rules behind each step are in [Pages and API](api.md).

1. Deliver the sample for your email and an upcoming week. `start` must be a Monday after today (Europe/Warsaw); the command computes the next one with GNU `date` (on macOS, type the date in) and shifts the day dates to match. The response shows `"account_created":true,"invitation_sent":true`.

   ```bash
   jq --arg email you@example.com --arg start "$(TZ=Europe/Warsaw date -d 'next monday' +%F)" '
     ((($start + "T00:00:00Z") | fromdate) - ((.week_start + "T00:00:00Z") | fromdate)) as $shift
     | def move: ((. + "T00:00:00Z") | fromdate) + $shift | strftime("%Y-%m-%d");
     .user.email = $email | .week_start = $start | .week_end |= move | .days |= map(.date |= move)' \
     scripts/fixtures/mo-delivery.sample.json > /tmp/mo-delivery.json

   curl -i http://localhost:4321/api/mo/deliveries \
     -H "Authorization: Bearer $MO_INGEST_TOKEN" \
     -H "Content-Type: application/json" \
     --data @/tmp/mo-delivery.json
   ```

2. Either open the invitation in Mailpit and set a password, or give the account a password through the local Admin API, using the local `SERVICE_ROLE_KEY` (from `npx supabase status -o env`) as both `apikey` and bearer token. Find the user's `<id>` in Studio (**Authentication → Users**) or with the `GET` below.

   ```bash
   curl -s http://127.0.0.1:54321/auth/v1/admin/users \
     -H "apikey: $SERVICE_ROLE_KEY" -H "Authorization: Bearer $SERVICE_ROLE_KEY" \
     | jq -r '.users[] | select(.email == "you@example.com") | .id'

   curl -X PUT http://127.0.0.1:54321/auth/v1/admin/users/<id> \
     -H "apikey: $SERVICE_ROLE_KEY" -H "Authorization: Bearer $SERVICE_ROLE_KEY" \
     -H "Content-Type: application/json" \
     -d '{"password": "<a password>", "email_confirm": true}'
   ```

3. Sign in at `/auth/signin` with that email and password, and check that `/dashboard` shows the delivered week. A user without a delivered upcoming week sees "No upcoming plan yet" instead (in the "Next week" tab once a current week exists).

4. Deliver a second week to see the tabs: run step 1 again with `--arg start` set to this week's Monday (Europe/Warsaw; today counts if it is a Monday), and send `/tmp/mo-delivery.json` with the same `curl`. The response shows `"account_created":false`. Reload `/dashboard`: it now has two tabs. "This week" shows the plan for the current week and "Next week" (open by default) the upcoming one. Neither shows recency notes yet: a week that has started can't be saved, and the upcoming one isn't saved.

5. Swap a meal: in "Next week", tap another option of any slot. The status line reads "Saved <time> · Editable until <Sunday before the week>". Reload `/dashboard`: now that next week is saved, it opens "This week"; in "Next week" the option is still selected. On a never-saved plan, "Keep these picks" saves it without swapping. The "This week" plan from step 4 has no controls: it has started, so the API answers 409 for it. Saving makes the plan count for recency notes at once: choosing a meal that is also chosen on an earlier day of the same saved week gives the later one a note straight away, and on a plan that isn't saved yet the same meal gets none.

6. Deliver a later week to see that "Next week" stays on the nearest one: run step 1 again with `--arg start` set to the Monday after the upcoming week you saved, and send `/tmp/mo-delivery.json` with the same `curl`. Reload `/dashboard`: "Next week" still shows the saved week, as it is the nearest upcoming one; the later week isn't shown until the saved one starts. Then it becomes "Next week", and every meal you chose in the saved week carries a note such as "In your plan 7 days earlier (Mon 12 Oct)". The recommended option you swapped away has no note, and neither does anything from the "This week" plan, which was never saved. Had you not saved the earlier week, the later one would show no notes at all.

7. Deliver a past week to see the history: run step 1 again with `--arg start` set to the Monday 7 days before this week's Monday, and send `/tmp/mo-delivery.json` with the same `curl` (a first delivery of a started week is stored). Open `/history` (the "History" link on the dashboard): it lists that week as "Not saved". Open it: it shows "Not saved: suggested picks" and each meal dimmed, with "Suggested, not recorded" and no faces. The dashboard's tabs don't change, and the week gives no recency notes, as it was never saved.

8. Rate a meal: open "This week" (from step 4). It was never saved and has started, so it is unknown: it shows "Not saved: suggested picks", every day is one closed "Not recorded" line, and opened, each meal is its suggested pick, dimmed, with "Suggested, not recorded" and no faces. Locally, save it as if you had kept its picks before Monday, in Studio's SQL editor:

   ```sql
   update weekly_plans set saved_at = now()
   where week_start = '<this Monday>' and user_id = (select id from auth.users where email = 'you@example.com');
   ```

   Reload `/dashboard`: "This week" shows faces under the meals of today and earlier days, and "Next week" gets recency notes from it. Tap a face, for example 😋. Reload: the face is still pressed, and in "Next week" every option with the same meal shows "Last rated 😋 Chef's kiss" and, as 😋 is 5/5, is listed first in its slot, with the star. The plan was saved in step 5, so its selection doesn't change; on a plan that isn't saved, the option would also be selected. Tap the pressed face again to clear the rating; after a reload the note is gone. Meals of later days and options that aren't chosen have no faces.

   Then tap "Didn't eat", the last button after the faces: "How was it?" changes to "Didn't eat", and after a reload "Next week" no longer counts that day in the meal's recency note. Mark every meal of a day this way and reload: the day is one closed "Not eaten" line. Open it and tap a face on one meal; after a reload the line reads "All rated".

9. Mark meals as not ordered: in "This week", rate a meal of today or an earlier day again, then open its day's "…" menu and pick "<Meal> not ordered". The page asks first, as the rating will be deleted; confirm, and after the reload (still on "This week") the meal shows only "Not ordered" and "Undo". Tap "Undo": the dish is back, with no rating. Then pick "Day not ordered" in a day's menu: the day becomes one line, "Not ordered" with "Undo", and "Undo" brings back all its meals. In "Next week" the same menu marks and undoes in place, without a reload, and the status line doesn't change.

## AI toolkit (optional)

The private package `@malpiszon/ai-toolkit` is an optional dependency. On `npm install` it copies its agent skills into `.claude/skills/` (gitignored) and keeps a managed block at the end of `CLAUDE.md`. `.npmrc` sends the `@malpiszon` scope to GitHub Packages and holds no token.

1. Store a classic GitHub PAT that has `read:packages` once, in your `~/.npmrc`. In bash, after deleting any existing `//npm.pkg.github.com/:_authToken=` line there, run `touch ~/.npmrc && chmod 600 ~/.npmrc && read -rsp 'PAT: ' T && echo && printf '//npm.pkg.github.com/:_authToken=%s\n' "$T" >> ~/.npmrc; unset T`. `~/.npmrc` is restricted to your user before the token is written, and the token never appears on a command line, so it is not echoed, kept in shell history or written to npm's debug logs. An earlier version of this step used `npm config set …:_authToken "$T"`, which writes the token in plain text to `~/.npm/_logs/`; if you ran it, delete those logs with `grep -l _authToken ~/.npm/_logs/* | xargs -r rm --`. `npm login --scope=@malpiszon --registry=https://npm.pkg.github.com --auth-type=legacy` with the PAT as the password also works where it does not hang; without `--auth-type=legacy` npm tries a browser login that GitHub Packages does not support.
2. Run `npm install`, then `npm run ai:check`. It prints the installed toolkit version, or fails with a hint pointing here. Without a token, npm skips the package silently, so `ai:check` is the only way to see that it is missing.
3. The toolkit's postinstall is approved by name in `package.json` `allowScripts`, so npm 11 runs it for every version without a warning, and npm 10 ignores the field. If the installed skills lag the package (for example after `npm install --ignore-scripts`), `ai:check` says so; run `npm rebuild @malpiszon/ai-toolkit`. `strict-allow-scripts` still fails the install here, because `esbuild` and `workerd` are not in `allowScripts`.

CI has no token: `npm ci` skips the package, and the pipeline does not need it. The 10x CLI is not used in this repo, because the toolkit overwrites the skill names it ships.
