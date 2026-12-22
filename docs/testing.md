# Testing

| Layer            | Command                           | Where                                                     | Needs                                                                    |
| ---------------- | --------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------ |
| Unit             | `npm test`                        | `src/**/*.test.ts`, `scripts/**/*.test.ts` (Vitest)       | Nothing (`bash`, `git`, `jq` for the agent-hook test)                    |
| Database         | `npx supabase test db`            | `supabase/tests/*.test.sql` (pgTAP)                       | Local Supabase running                                                   |
| Migration replay | `npm run test:replay`             | `scripts/migration-replay.sh`, `supabase/replay/` (pgTAP) | Local Supabase running, `psql` or `docker`; **wipes the local database** |
| Smoke (HTTP)     | `npm run smoke`                   | `scripts/smoke.mjs`                                       | A running server and Supabase, see below                                 |
| E2E (browser)    | `npm run test:e2e`                | `tests/e2e/` (Playwright, Chromium)                       | Local Supabase running, `.env` as below                                  |
| Lint and types   | `npm run lint`, `npx astro check` |                                                           | `npx astro sync` once, as CI does                                        |

## Database tests

Each `supabase/tests/*.test.sql` file runs in one transaction (`begin; select plan(N); … finish(); rollback;`) with its own fixed user UUIDs and emails, inserted into `auth.users`. A file acts as a user with `set local role authenticated` plus `set_config('request.jwt.claims', …, true)`, and sends MO deliveries as `set local role service_role`. Most files build their dates from the real Warsaw today; `date_boundaries.test.sql` and `second_user_isolation.test.sql` pin it ([Pinning today](#pinning-today)). Besides the per-rule files:

- `rpc_contract.test.sql` pins every RPC the Worker calls (argument names and types, return type, EXECUTE grants) and the columns it reads, so a migration pushed before its code merges can't break the deployed Worker. A new or changed RPC adds its rows here.
- `warsaw_today.test.sql` pins `private.warsaw_date()` at Warsaw midnight in summer and winter time, and fails when any function in `public` or `private` derives a date without `private.warsaw_today()` (`at time zone`, `current_date`, `now()::date`, …). Every SQL date rule calls that helper.
- `exposed_surface.test.sql` pins everything `anon` and `authenticated` can reach in the exposed schemas (`public`, `graphql_public`): the four tables with RLS on, their policies, table and column grants, callable functions with their security definer flag, and schema privileges. It also pins Realtime and Storage empty: no table in a publication, no bucket, no policy in either schema. A new object or grant fails it, as Supabase's default privileges grant both roles everything new in `public`; the migration either revokes or adds the row.
- `second_user_isolation.test.sql` acts as a second user and as anon against another user's real rows on every table and function of that allowlist, with today pinned: reads return none of them, direct writes raise `42501`, the definer RPCs answer `not_found`, the invoker RPCs return nothing, the service-role RPCs are refused. It then compares the owner's rows with a snapshot and checks that every option's and rating's `user_id` equals its plan's.
- `date_boundaries.test.sql` checks the cut-off, the rating window, `week_started` and the late-rating re-pick at their boundary days, with today pinned.
- `delivery_atomicity.test.sql` re-sends a saved upcoming week with options that fail a `plan_meal_options` constraint on insert (a score of 11, a duplicate `(date, type, variant_index)`, a `null` name), after `ingest_weekly_plan` has updated the plan row and deleted its options. Each case expects the constraint's error and then compares the plan row, every option row, the chosen options and `saved_at` with a snapshot taken before.
- `week_resubmission.test.sql` holds the re-send rules (identical, never saved, saved, dish gone, started, a dropped day or slot, a changed `week_end` or `provider`); `pg_temp.state(<plan>)` snapshots every other plan and option row, so each case also proves other weeks and users are untouched.

Week selection on the dashboard and in history (`src/lib/services/plans.ts`) is unit-tested with fixed `today` strings against rows, through the in-memory PostgREST fake `src/test/fake-supabase.ts`. The fake throws on any builder method it doesn't implement.

The MO delivery route (`src/pages/api/mo/deliveries.ts`) only reads `MO_INGEST_TOKEN` and creates the service client; its logic is `handleMoDelivery(request, { token, supabase })` in `src/lib/services/mo-deliveries.ts`, so Vitest loads it without `astro:env`. `mo-deliveries.test.ts` gives it a stub client whose `rpc` answers a scripted `{ data, error }` and mocks `reportHandledError`, then checks every status and body in the contract's [Responses](mo-delivery-contract.md#responses-and-retry-policy) table except the provisioning branch (the stub never answers `unknown_user`), and what reaches the RPC (`p_raw` as received, `p_run_id`, one `p_options` row per variant).

### Pinning today

A test file pins "today" by replacing `private.warsaw_today()` inside its transaction, so the change is rolled back with the file:

```sql
begin;
select plan(N);

-- As postgres (the helper's owner), before any `set local role`, or after `reset role`.
create or replace function private.warsaw_today()
returns date
language sql
stable
set search_path = ''
as $$
  select date '2026-03-30';
$$;
```

Pin one date per file, at the top, and build every fixture date from it. Choose a date far from the real one: a function that bypasses the helper then fails on every run, not only near Warsaw midnight. Make the first assertion one the real date would answer differently, so it proves the pin took effect. Locally `postgres` isn't a superuser, so the replacement fails with "must be owner" under another role.

## Migration replay

`npm run test:replay` (`scripts/migration-replay.sh [base-version]`) checks the newest migration over existing rows:

1. `npx supabase db reset --version <base>`, where the base defaults to the second-newest file in `supabase/migrations/`;
2. loads `supabase/replay/seed.sql`, with `psql` against `DB_URL` from `npx supabase status -o env`, or, without `psql` on `PATH`, through `docker exec` into `supabase_db_<project_id>`. The seed creates two users and their history, current, saved and unsaved upcoming weeks and ratings through the RPCs only (the started weeks are saved with a direct update, as no RPC can save a started week and a never-saved started week can't be rated), then snapshots every slot, the chosen options of saved plans and started weeks, the ratings and each plan's `saved_at`, `week_start` and `week_end` into the `replay_snapshot` schema;
3. `npx supabase migration up`;
4. `npx supabase test db supabase/replay/checks.test.sql`: the snapshotted choices, ratings and plan dates are unchanged, and every slot is still there with exactly one chosen option;
5. `npx supabase test db`: the full suite, now over the seeded rows.

Any failing step exits non-zero. The reset **wipes the local database** shared with `npm run dev`, the smoke test and other worktrees, so the script refuses to run unless `MIGRATION_REPLAY_WIPES_LOCAL_DB=1` (the CI step sets it). Afterwards the local database is at the newest migration with only the seed rows, plus the `replay_snapshot` schema, which the next `db reset` removes; re-deliver a week to sign in again ([dev walkthrough](dev-walkthrough.md)).

With no argument only the newest migration runs over the seeded rows: a PR that adds several migrations should also run the script with the newest version on `master` as the base, as the reset applies the others before the seed. An older base replays every migration after it, but no further back than `20261008180000`: the seed calls the RPCs as they are from that version on. The seed creates rows only through RPCs that `rpc_contract.test.sql` pins, plus that one `saved_at` update, so it keeps working at the previous version. The checks live outside `supabase/tests/` on purpose, as the plain `supabase test db` would run them without a snapshot.

## Smoke test

`scripts/smoke.mjs` is a dependency-free Node script that drives the app over HTTP the way a browser and MO do. Run it after dependency upgrades and before opening a PR that touches a flow it covers:

```bash
npm run dev            # or: npm run build && npm run preview
BASE_URL=http://localhost:4321 MO_INGEST_TOKEN=<the server's token> \
  SUPABASE_URL=… SUPABASE_KEY=… SUPABASE_SERVICE_ROLE_KEY=… MAILPIT_URL=http://127.0.0.1:54324 \
  npm run smoke
```

| Variable                    | Required | Purpose                                                                                                                                                                                                                                                                                                   |
| --------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BASE_URL`                  | no       | Server under test; defaults to `http://localhost:4321`                                                                                                                                                                                                                                                    |
| `MO_INGEST_TOKEN`           | yes¹     | Must match the server's token                                                                                                                                                                                                                                                                             |
| `SUPABASE_URL`              | yes¹     | The Supabase instance the server uses; must be `127.0.0.1` or `localhost`, or the smoke stops                                                                                                                                                                                                             |
| `SUPABASE_SERVICE_ROLE_KEY` | yes¹     | Creates the smoke user and generates email-link tokens through the Admin API (there is no sign-up), and saves the current week through PostgREST                                                                                                                                                          |
| `SUPABASE_KEY`              | no       | The anon key; checks that it can't execute `ingest_weekly_plan` directly, reads plans through PostgREST as their owner for the delivery round trip, and calls PostgREST as the second user. Without it: `SKIP  anon grant check`, `SKIP  delivery round trip` and `SKIP  second user's database API pass` |
| `MAILPIT_URL`               | no       | Reads one real reset email from local Supabase's Mailpit. Without it: `SKIP  real reset email`                                                                                                                                                                                                            |
| `KEEPALIVE_EXPECT_FAILURE`  | no       | `1` runs only the keep-alive check and expects it to fail (CI points a preview at an unreachable Supabase)                                                                                                                                                                                                |

For a full run the server under test needs `SUPABASE_SERVICE_ROLE_KEY` and `MO_INGEST_TOKEN` configured too.

¹ Not needed with `KEEPALIVE_EXPECT_FAILURE=1`, which only fires the keep-alive: the script then needs only `BASE_URL`, and the server only `SUPABASE_URL` and `SUPABASE_KEY` (CI sets an unreachable `SUPABASE_URL`).

What it covers, each with its error and edge cases (unauthenticated calls, other users' data, invalid bodies):

- **Landing and sign-in:** `/` in both states, the sign-in page and its reset link, sign-in, protected pages, sign-out.
- **MO delivery:** token check, account creation for a new email, deliveries of the past, current, upcoming and a later week, identical and changed re-deliveries, 409 `week_started`.
- **Delivery round trip** (with `SUPABASE_KEY`, steps named `round trip: …`): snapshots the smoke user's plans and options, delivers `scripts/fixtures/mo-delivery.edge-cases.json` (a contract-valid week of edge cases: 7 days, all six meal types, 10 variants with a top-score tie, empty `composition`, missing, partial and extended `nutrition`, 0, 1 and 5 justifications, unknown keys at every level including `nutrition` and a justification, a `run_id`) to a new email, gives that account a password through the Admin API and signs it in, then reads its plan with `plan_meal_options(*)` through PostgREST. The plan's `provider`, `week_start`, `week_end`, `mo_run_id` and `raw_payload` must equal what was sent, and every option row must equal `expectedOptions(payload)`, which derives the rows from the contract's field table, not from `src/lib/mo-delivery.ts`; a failure prints the first differing path (e.g. `options.<date> lunch #2.nutrition.fat_g`). Another week for the same address in mixed case answers `account_created: false` and the owner then reads both weeks; last, the smoke user's rows equal the snapshot.
- **Dashboard and history:** "No upcoming plan yet", the "This week" and "Next week" tabs, "Next week" staying on the nearest week, `/history` and `/history/<id>` (including 404s).
- **Swap and save:** swapping, `plan_locked`, a swap surviving re-deliveries, recency notes only from saved plans.
- **Ratings:** the never-saved current week shown as unknown ("Suggested, not recorded", no faces) and its chosen meal refused (409 `not_rateable`); then, after the fixture saves that week through the service role (as if kept before it started), rating, clearing, `not_rateable`, "Last rated" on "Next week", an unknown string as the rating refused (400), marking the rated meal "Didn't eat" ("Next week" then shows neither "Last rated" nor a recency note on it) and rating it again, and rating-ordered options (a 5/5 meal first and re-picked, a 1/5 meal last).
- **Not ordered:** a mark without a session (401) or without a true or false mark (400), marking a chosen meal of this week, rating it then refused (409 `not_rateable`), undo and rating it again, marking and undoing a whole day (the slot count covers every meal of it), and a day older than today minus 7 (409 `mark_locked`).
- **Email links:** invitation and reset links opened without using the token, short passwords, used, replaced and made-up tokens, the token-less retry after a refused password, an account created by a delivery claiming itself, and (with `MAILPIT_URL`) one real reset email.
- **Isolation** (steps named `second user: …`): snapshots the smoke user's plans, options and ratings past RLS, then a second user, created with a password and a week of their own, signs in. Their dashboard shows none of the smoke user's meals; choosing, confirming, rating, clearing, marking not eaten and marking not ordered with the smoke user's ids answer 404 `not_found`; choosing their own option with the smoke user's `planId` returns none of the smoke user's recency; the smoke user's past week is a 404. With `SUPABASE_KEY`, the database API pass calls PostgREST with the anon key and the second user's own token: each table returns only their rows, POST, PATCH and DELETE with the smoke user's ids answer 403 `42501`, the definer RPCs answer `P0002` `not_found`, the invoker RPCs return nothing (the smoke user gets rows from both), and the service-role RPCs answer 403 `42501`. Last, the smoke user's rows equal the snapshot.
- **Keep-alive:** fires the Cron Trigger (`/cdn-cgi/handler/scheduled`) and expects success.

The smoke test guards the flows end to end; it is not a substitute for unit and database tests of new logic.

## E2E

`npm run test:e2e` (`npx playwright test`) runs the Playwright suite in Chromium against a production build served on the Cloudflare runtime (`npm run build && npm run preview`, started by Playwright). Six specs:

- `tests/e2e/critical-journey.spec.ts`: one journey for a new user each run (`e2e-journey-<uuid>@example.com`), in a browser without a stored session. MO delivers this week and next week, the invitation email from Mailpit opens the set-password page, the user sets a password, keeps next week's picks, swaps a meal, rates this Monday's meal, signs out, signs in again and finds the swap and the rating still there. It asserts only what needs a browser (the tab the dashboard opens: "Next week" while next week is unsaved, "This week" once it is saved; hydrated islands, the save status, the rating toggles, the cookie session); the rules behind them (cut-off, rating window, re-sends, expired links, isolation) are pgTAP and smoke territory and aren't re-checked here.
- `tests/e2e/rated-days.spec.ts`: a fully rated day on "This week" collapses without getting in the way of rating. One new user each run (`e2e-rated-days-<uuid>@example.com`, so an earlier run's ratings can't leave Monday collapsed), created by delivering this week and setting a password through the Admin API, signs in in a browser without a stored session and rates both of Monday's meals. After a reload Monday is one closed line ("All rated", no faces) whose day heading is still exposed as a heading inside the summary, while Tuesday is open; Enter on the focused summary opens it and shows the faces; one rating then changes and the other clears, each pressed state updating; after another reload Monday is open again, as it is no longer fully rated. Which days count as fully rated is unit-tested (`src/lib/ratings.test.ts`).
- `tests/e2e/not-ordered.spec.ts`: on "This week", a rated meal is marked not ordered from its day's "…" menu after the confirmation; the reload stays on "This week" and shows "Not ordered" with no dish or faces, and undo brings the faces back without the deleted rating. Marking both meals of the day one by one then turns it into one compact "Not ordered" line. One new user each run, as in `rated-days.spec.ts`. The rules behind it (cut-off, rating deletion, re-picks) are pgTAP and smoke territory.
- `tests/e2e/not-eaten.spec.ts`: on "This week", "Didn't eat" replaces a rating on one of Monday's meals and marks the other; after a reload Monday is one closed "Not eaten" line, and a face on one meal turns it into "All rated". Marking a not-eaten meal not ordered asks nothing, both after a reload and right after the mark replaced a rating on the same page. One new user each run, as in `rated-days.spec.ts`. The rules behind it (window, recency, re-picks) are pgTAP and smoke territory.
- `tests/e2e/unknown-week.spec.ts`: a never-saved week delivered after it started shows "Not saved: suggested picks" on "This week", Monday as one closed "Not recorded" line and, opened, each meal dimmed with "Suggested, not recorded" and no faces; a meal is marked not ordered without a confirmation and undone, bringing the suggested pick back. One new user each run, as in `rated-days.spec.ts`.
- `tests/e2e/seed.spec.ts`: the signed-in dashboard renders an upcoming week and survives a reload. It runs on the session the `setup` project (`tests/e2e/auth.setup.ts`) stores: setup delivers next week for `E2E_USERNAME` (creating the account on an empty stack), sets its password to `E2E_PASSWORD` through the Admin API and signs in.

All pass on any date and on a stack where none of their users exists yet, and again right away; nothing needs resetting between runs. The helpers in `tests/e2e/support/`:

- `deliveries.ts`: `thisMonday`/`nextMonday` from a Warsaw today (`todayInWarsaw`, as the dashboard uses) and `deliverWeek`, which posts `scripts/fixtures/mo-delivery.sample.json` moved to the given week to `/api/mo/deliveries`.
- `users.ts`: `ensureUserWithPassword` creates or updates a confirmed auth user with a password.
- `plans.ts`: `saveWeek` sets `weekly_plans.saved_at` of a delivered week through PostgREST, as if its picks were kept the evening before it started; the four rating specs call it for this week, as a never-saved started week can't be rated.
- `mailpit.ts`: `readInvitationLink` waits up to 15 s for the newest email to an address and returns its `/auth/set-password?token_hash=…&type=invite` link with the host replaced by Playwright's `baseURL`, as the email links to `site_url` (`http://localhost:4321`), which needn't be where the e2e app runs.
- `auth.ts`: `signIn` and `setPassword` through the real forms, waiting for the island to hydrate first.

To run locally, install Chromium once (`npx playwright install chromium`; `npm install` doesn't download browsers), and with local Supabase running, add to `.env` (`playwright.config.ts` loads it):

| Variable                                                       | Purpose                                                                               |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `E2E_PORT`                                                     | Preview port; defaults to 4321, so set `4322` when `npm run dev` holds 4321           |
| `E2E_USERNAME`, `E2E_PASSWORD`                                 | The `setup` user, e.g. `e2e-test@example.com`; created or re-provisioned on every run |
| `MO_INGEST_TOKEN`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | The app's values: the helpers deliver weeks, provision users and save weeks with them |
| `MAILPIT_URL`                                                  | Optional; local Supabase's Mailpit, default `http://127.0.0.1:54324`                  |

`playwright.config.ts` refuses to run when `SUPABASE_URL` isn't `127.0.0.1` or `localhost`: the helpers reset a password, create accounts and write `weekly_plans.saved_at` with the service-role key. Outside CI an already running server on `E2E_PORT` is reused instead of a new build, so stop a stale preview after changing code. Local and CI auth emails aren't rate limited: `email_sent` under `[auth.rate_limit]` in `supabase/config.toml` applies only with `auth.email.smtp` enabled, and the local stack sends through Mailpit with no practical limit, so repeated runs and retries need no email handling.

A failure keeps its trace (`trace: "retain-on-failure"`); `npx playwright show-report` opens the HTML report in `playwright-report/`. Traces record typed values and request headers, so a report contains `E2E_PASSWORD`, the journey user's password and the `MO_INGEST_TOKEN` bearer header: use test-only values, as CI does.

## Agent hooks

Claude Code runs two hooks from `.claude/settings.json` (scripts in `.claude/hooks/`, both need `jq`). Their output goes to the agent (exit 2 + stderr), so it fixes what they report before handing back.

- **After each `Write`/`Edit`** (`related-tests.sh`, 60 s): an edited file under `src/lib/` or `src/test/` runs `vitest related <file>` (a test file runs itself); UI code has no unit tests and is left to the end-of-turn sweep; an edited `supabase/tests/*.sql` runs that pgTAP file. With local Supabase down, the agent and the user get a notice instead.
- **At the end of each turn** (`end-of-turn.sh`, 300 s): every file changed against `HEAD` plus untracked ones, including files written through the shell. Changed code runs ESLint on those files and the whole unit suite side by side (~80 s); type errors are left to `npx astro check` in the phase checks and CI, as it alone takes ~2.5 min; a changed migration, pgTAP file or `supabase/seed.sql` runs `supabase test db` (other `supabase/` files, such as `config.toml` or email templates, run no database check). New migrations are applied first with `npx supabase migration up` (it only adds, never resets); one that fails to apply is reported like a failing test. An edited migration that is already applied stays at its old version until `npx supabase db reset` (wipes local data), and the hook says so. With local Supabase down, or when `migration up` refuses because the local database's history differs from this checkout (another worktree or branch sharing the stack), pgTAP is skipped and the hook says so. A tree identical to the last sweep is not checked again: green stays green, and a red tree that was already reported only gets a one-line note, so a question in a later turn doesn't re-run the checks or send the agent back. The agent gets one retry; what is still red after that is left to CI. A turn that changed code takes ~80 s to finish; the spinner says so. A message typed meanwhile is answered first, and the hook's feedback arrives after it.

`scripts/__tests__/agent-hooks.test.ts` (part of `npm test`) runs both scripts in throwaway git repos with stubbed ESLint, astro, Vitest and Supabase CLI. Change it with the scripts. After editing the settings, restart the Claude Code session; `/hooks` lists what is loaded.

## CI

`.github/workflows/ci.yml` runs on every push and PR to `master`:

- **ci:** `npm run lint`, `npm test`, `npx astro check`, `npm run build` (with the `SUPABASE_URL` and `SUPABASE_KEY` repository secrets), then a Worker bundle check: `npx wrangler deploy --dry-run` (no Cloudflare credentials) must report a total upload under 64 MiB, Cloudflare's uncompressed size limit, which also catches a bundling error from the Sentry packages. The build has no Sentry token or DSN, so it generates no source maps.
- **smoke:** starts local Supabase with the Supabase CLI (Mailpit included), runs `supabase test db`, builds, serves the production preview on the Cloudflare runtime with a fixed test `MO_INGEST_TOKEN`, and runs `npm run smoke` with every variable above set. It then rebuilds against an unreachable `SUPABASE_URL` and runs the smoke with `KEEPALIVE_EXPECT_FAILURE=1`, proving failed pings are reported. Last, as it resets the database, "Migration replay over seeded data" runs `npm run test:replay` (see [Migration replay](#migration-replay)). No secrets needed. A PR that only changes docs (root-level `*.md`, `docs/`, `context/`, `.claude/`) skips this job; the **changes** job decides (renames count both paths), pushes to `master` always run it, and so does a PR whose **changes** job fails.
- **e2e:** starts its own local Supabase (Mailpit included), writes `.env` and `.dev.vars` with a fixed test `MO_INGEST_TOKEN` and `MAILPIT_URL`, installs Chromium and runs `npx playwright test`, which builds and previews on 4321 (the invitation links' host). `E2E_USERNAME`/`E2E_PASSWORD` are test-only values in the job env. In CI a test gets one retry. When any test failed, even one that passed on its retry, the job uploads `playwright-report/` and `test-results/` (traces included) as the `playwright-report` artifact. It skips docs-only PRs the same way as smoke, and is a required status check on `master`.
- **deploy** (pushes to `master` only, after all three jobs pass): `npm run build` with the Sentry token, DSN and release (the commit SHA; the build uploads the source maps and deletes them), a step that fails when any `*.map` file is left in `dist/`, `npx wrangler deploy` with the DSN and release as `--var`s (see [deployment](deployment.md#error-monitoring-sentry)), then a post-deploy smoke against production. It checks that `/auth/signin` loads, `/dashboard` redirects, a wrong sign-in reaches Supabase (`error=invalid_credentials`, not `not_configured`), and a token-less `POST /api/mo/deliveries` answers 401. There, 503 means the Worker secrets are missing (the dashboard and history pages also answer 503 when their plans can't be loaded, a database fault, not missing secrets); 403 or a challenge page means Cloudflare bot protection is blocking MO.
