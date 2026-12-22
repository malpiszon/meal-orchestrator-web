-- S-02 (unknown-unsaved-plans): pins the unknown rule (context/changes/unknown-unsaved-plans/plan.md), with
-- today pinned to 2026-03-30 (T), a date the real one never matches. The expected values come from the
-- plan's rules, not from the functions:
-- - a plan whose week has started and that was never saved (saved_at is null) is unknown: rate_meal on its
--   chosen option raises not_rateable, rating or clearing, both for a week that started unsaved and for a
--   week first delivered after it started (ingest_weekly_plan);
-- - the same option rates once the plan is saved, and a saved started plan rates as before;
-- - not-ordered marks (set_not_ordered) mark and unmark on an unknown plan.
-- The migration's one-off cleanup (delete the ratings on unknown plans, re-pick) is a do block that can't
-- be called from here; it is checked by the production count after the push.
-- Fixture dates are fixed: pg_temp.d(n) is T + n days. Run with `npx supabase test db`.
begin;
select plan(16);

-- Pin today, as postgres (the helper's owner), before any role switch. Rolled back with the file.
create or replace function private.warsaw_today()
returns date
language sql
stable
set search_path = ''
as $$
  select date '2026-03-30';
$$;

-- Proves the pin took effect: the real date is never T.
select is(private.warsaw_today(), date '2026-03-30', 'today is pinned to T (2026-03-30)');

-- The pinned today, T, plus p_day days.
create function pg_temp.d(p_day int) returns date
language sql immutable as $$ select date '2026-03-30' + p_day $$;

-- One lunch option of a delivery payload.
create function pg_temp.o(p_day int, p_variant int, p_meal text, p_score int, p_rec boolean)
returns jsonb
language sql immutable as $$
  select jsonb_build_object('meal_date', pg_temp.d(p_day), 'meal_type', 'lunch', 'variant_index', p_variant,
    'provider_meal_id', p_meal, 'name', p_meal, 'score', p_score, 'is_recommended', p_rec)
$$;

insert into auth.users (id, email) values
  ('e0e0e0e0-0000-0000-0000-0000000000a1', 'example-unknown@test.local');

-- 90..01: started T, never saved: NOW chosen on T, ALT only offered. 90..02: started T-7, saved before it
-- started: SAVED chosen on T-3.
insert into public.weekly_plans (id, user_id, provider, week_start, week_end, raw_payload, saved_at) values
  ('90000000-0000-0000-0000-000000000001', 'e0e0e0e0-0000-0000-0000-0000000000a1', 'ntfy',
   pg_temp.d(0), pg_temp.d(4), '{}', null),
  ('90000000-0000-0000-0000-000000000002', 'e0e0e0e0-0000-0000-0000-0000000000a1', 'ntfy',
   pg_temp.d(-7), pg_temp.d(-3), '{}', '2026-03-22 10:00+00');

insert into public.plan_meal_options
  (id, plan_id, user_id, meal_date, meal_type, variant_index, provider_meal_id, name, score, is_recommended, is_chosen)
values
  ('e1000000-0000-0000-0000-0000000000a1', '90000000-0000-0000-0000-000000000001', 'e0e0e0e0-0000-0000-0000-0000000000a1',
   pg_temp.d(0), 'lunch', 0, 'NOW', 'NOW', 8, true, true),
  ('e1000000-0000-0000-0000-0000000000a2', '90000000-0000-0000-0000-000000000001', 'e0e0e0e0-0000-0000-0000-0000000000a1',
   pg_temp.d(0), 'lunch', 1, 'ALT', 'ALT', 7, false, false),
  ('e2000000-0000-0000-0000-0000000000a1', '90000000-0000-0000-0000-000000000002', 'e0e0e0e0-0000-0000-0000-0000000000a1',
   pg_temp.d(-3), 'lunch', 0, 'SAVED', 'SAVED', 8, true, true);

-- A first delivery of the week starting T-14, after it started (stored, never saved): LATE chosen on T-7,
-- inside the rating window.
set local role service_role;
select public.ingest_weekly_plan('example-unknown@test.local', 'ntfy', pg_temp.d(-14), pg_temp.d(-10), 'late',
  '{"week":"t-14"}'::jsonb, to_jsonb(array[pg_temp.o(-7, 0, 'LATE', 8, true), pg_temp.o(-7, 1, 'LALT', 6, false)]));
reset role;

select ok(
  (select saved_at is null
     from public.weekly_plans
    where user_id = 'e0e0e0e0-0000-0000-0000-0000000000a1' and week_start = pg_temp.d(-14)),
  'fixture: the late-delivered week starting T-14 is stored and never saved'
);
select ok(
  (select o.is_chosen
     from public.plan_meal_options o
    where o.user_id = 'e0e0e0e0-0000-0000-0000-0000000000a1' and o.provider_meal_id = 'LATE'),
  'fixture: LATE is the chosen option of the late-delivered week, so its refusals below come from saved_at'
);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"e0e0e0e0-0000-0000-0000-0000000000a1","role":"authenticated"}', true);

-- Unknown: the never-saved week starting today.
select throws_ok(
  $$ select public.rate_meal('e1000000-0000-0000-0000-0000000000a1', 5::smallint) $$,
  '55000', 'not_rateable',
  'unknown: rating the chosen meal of a never-saved week that started today raises not_rateable'
);
select throws_ok(
  $$ select public.rate_meal('e1000000-0000-0000-0000-0000000000a1', null) $$,
  '55000', 'not_rateable',
  'unknown: clearing the chosen meal of a never-saved week that started today raises not_rateable'
);

-- Unknown: the late-delivered week.
select throws_ok(
  format($$ select public.rate_meal(%L, 4::smallint) $$,
    (select o.id from public.plan_meal_options o
      where o.user_id = 'e0e0e0e0-0000-0000-0000-0000000000a1' and o.provider_meal_id = 'LATE')),
  '55000', 'not_rateable',
  'unknown: rating the chosen meal of a week delivered after it started raises not_rateable'
);
select throws_ok(
  format($$ select public.rate_meal(%L, null) $$,
    (select o.id from public.plan_meal_options o
      where o.user_id = 'e0e0e0e0-0000-0000-0000-0000000000a1' and o.provider_meal_id = 'LATE')),
  '55000', 'not_rateable',
  'unknown: clearing the chosen meal of a week delivered after it started raises not_rateable'
);

-- Saved: a started week saved before it started rates.
select is(
  public.rate_meal('e2000000-0000-0000-0000-0000000000a1', 4::smallint),
  4::smallint,
  'saved: rating the chosen meal of a saved started week succeeds'
);

-- Not-ordered marks work on the unknown week.
select is(
  public.set_not_ordered('90000000-0000-0000-0000-000000000001', pg_temp.d(0), 'lunch', true),
  1,
  'marks: marking a meal of a never-saved started week returns 1'
);
select results_eq(
  $$ select meal_date, meal_type from public.plan_not_ordered_slots
      where plan_id = '90000000-0000-0000-0000-000000000001' $$,
  $$ values (date '2026-03-30', 'lunch') $$,
  'marks: the mark is stored'
);
select is(
  public.set_not_ordered('90000000-0000-0000-0000-000000000001', pg_temp.d(0), null, false),
  1,
  'marks: unmarking the day of a never-saved started week returns 1'
);
select is_empty(
  $$ select 1 from public.plan_not_ordered_slots where plan_id = '90000000-0000-0000-0000-000000000001' $$,
  'marks: the mark is removed'
);
reset role;

select results_eq(
  $$ select option_id, rating::int from public.meal_ratings
      where user_id = 'e0e0e0e0-0000-0000-0000-0000000000a1' $$,
  $$ values ('e2000000-0000-0000-0000-0000000000a1'::uuid, 4) $$,
  'only the saved week''s rating is stored; the refused calls stored nothing'
);
select ok(
  (select saved_at is null from public.weekly_plans where id = '90000000-0000-0000-0000-000000000001'),
  'the refused ratings and the marks leave the unknown week unsaved'
);

-- Once saved (as if before it started), the same meal rates.
update public.weekly_plans set saved_at = '2026-03-29 10:00+00'
 where id = '90000000-0000-0000-0000-000000000001';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"e0e0e0e0-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
select is(
  public.rate_meal('e1000000-0000-0000-0000-0000000000a1', 5::smallint),
  5::smallint,
  'saved: the same meal rates once its week is saved'
);
select is(
  public.rate_meal('e1000000-0000-0000-0000-0000000000a1', null),
  null::smallint,
  'saved: and its rating clears'
);
reset role;

select * from finish();
rollback;
