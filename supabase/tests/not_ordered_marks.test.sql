-- S-01 (no-order-day): pins the not-ordered marks (context/changes/no-order-day/plan.md), with today pinned
-- to 2026-03-30 (T), a date the real one never matches. The expected values come from the plan's rules, not
-- from the functions:
-- - set_not_ordered marks or unmarks one slot, or every slot of a day (null meal type), and returns the
--   number of slots it covered; unmarking a day also removes the single marks made before;
-- - cut-off: meal_date >= T-7 can be marked and unmarked, T-8 raises mark_locked, and future days of a
--   started week and days of an upcoming week can;
-- - not_found for an unknown plan, another user's plan, and a date or meal type the plan does not offer;
-- - marking a rated meal deletes the rating and re-picks the unsaved upcoming plans offering it, not the
--   saved ones; rate_meal refuses a marked slot; undo restores no rating but keeps the chosen dish;
-- - get_plan_recency ignores a marked chosen meal of a saved plan;
-- - a mark never changes saved_at or is_chosen, and a re-delivery of an upcoming week keeps the marks, also
--   of a slot a re-send drops and a later one brings back;
-- - a day mark over two rated meals re-picks the unsaved upcoming plans of both; a null p_not_ordered raises.
-- Fixture dates are fixed: pg_temp.d(n) is T + n days. Run with `npx supabase test db`.
begin;
select plan(53);

-- Pin today, as postgres (the helper's owner), before any role switch. Rolled back with the file.
create or replace function private.warsaw_today()
returns date
language sql
stable
set search_path = ''
as $$
  select date '2026-03-30';
$$;

-- The pinned today, T, plus p_day days.
create function pg_temp.d(p_day int) returns date
language sql immutable as $$ select date '2026-03-30' + p_day $$;

-- One option of a delivery payload.
create function pg_temp.o(p_day int, p_type text, p_variant int, p_meal text, p_score int, p_rec boolean)
returns jsonb
language sql immutable as $$
  select jsonb_build_object('meal_date', pg_temp.d(p_day), 'meal_type', p_type, 'variant_index', p_variant,
    'provider_meal_id', p_meal, 'name', p_meal, 'score', p_score, 'is_recommended', p_rec)
$$;

-- A delivery for user M of the week starting at p_day, as the delivery route makes it.
create function pg_temp.send(p_day int, p_raw jsonb, variadic p_options jsonb[])
returns uuid
language sql volatile as $$
  select public.ingest_weekly_plan('example-marks@test.local', 'ntfy', pg_temp.d(p_day), pg_temp.d(p_day + 4),
    p_raw->>'v', p_raw, to_jsonb(p_options))
$$;

-- The marked slots of a plan, by day offset and meal type.
create function pg_temp.marks(p_plan uuid) returns table (day int, meal_type text)
language sql stable as $$
  select meal_date - pg_temp.d(0), meal_type from public.plan_not_ordered_slots
   where plan_id = p_plan
   order by meal_date, meal_type
$$;

-- The chosen dishes of a plan, by day offset and meal type.
create function pg_temp.chosen(p_plan uuid) returns table (day int, meal_type text, provider_meal_id text)
language sql stable as $$
  select meal_date - pg_temp.d(0), meal_type, provider_meal_id from public.plan_meal_options
   where plan_id = p_plan and is_chosen
   order by meal_date, meal_type
$$;

-- M's plan of the week starting at p_day.
create function pg_temp.pid(p_day int) returns uuid
language sql stable as $$
  select id from public.weekly_plans
   where user_id = 'c0c0c0c0-0000-0000-0000-00000000000a' and week_start = pg_temp.d(p_day)
$$;

-- M marks, N is another user.
insert into auth.users (id, email) values
  ('c0c0c0c0-0000-0000-0000-00000000000a', 'example-marks@test.local'),
  ('c0c0c0c0-0000-0000-0000-00000000000b', 'example-other@test.local');

-- M: 70..01 started and saved (T-9 .. T-5): OLD on T-8, SOUP and STEW on T-7, RATED on T-5 (rated 1/5).
-- 70..02 started, unsaved (T .. T+4): NOW on T, LATER on T+2. 70..03 upcoming, unsaved (T+7): RATED or ALT,
-- ALT picked because of the 1/5. 70..04 upcoming, saved (T+14): RATED or ALT with ALT chosen, and SOUP and
-- STEW on T+15, which get recency notes from T-7. 70..05 (T+28) and 70..06 (T+35), upcoming and unsaved:
-- SOUP or SOUPALT on T+28 lunch and STEW or STEWALT on T+35 dinner, with the lower-scored ALT chosen (as
-- if T-7's SOUP and STEW were rated low). N: 71..01 started (T-7).
insert into public.weekly_plans (id, user_id, provider, week_start, week_end, raw_payload, saved_at) values
  ('70000000-0000-0000-0000-000000000001', 'c0c0c0c0-0000-0000-0000-00000000000a', 'ntfy',
   pg_temp.d(-9), pg_temp.d(-5), '{}', '2026-03-15 10:00+00'),
  ('70000000-0000-0000-0000-000000000002', 'c0c0c0c0-0000-0000-0000-00000000000a', 'ntfy',
   pg_temp.d(0), pg_temp.d(4), '{}', null),
  ('70000000-0000-0000-0000-000000000003', 'c0c0c0c0-0000-0000-0000-00000000000a', 'ntfy',
   pg_temp.d(7), pg_temp.d(11), '{}', null),
  ('70000000-0000-0000-0000-000000000004', 'c0c0c0c0-0000-0000-0000-00000000000a', 'ntfy',
   pg_temp.d(14), pg_temp.d(18), '{}', '2026-03-25 10:00+00'),
  ('70000000-0000-0000-0000-000000000005', 'c0c0c0c0-0000-0000-0000-00000000000a', 'ntfy',
   pg_temp.d(28), pg_temp.d(32), '{}', null),
  ('70000000-0000-0000-0000-000000000006', 'c0c0c0c0-0000-0000-0000-00000000000a', 'ntfy',
   pg_temp.d(35), pg_temp.d(39), '{}', null),
  ('71000000-0000-0000-0000-000000000001', 'c0c0c0c0-0000-0000-0000-00000000000b', 'ntfy',
   pg_temp.d(-7), pg_temp.d(-3), '{}', null);

insert into public.plan_meal_options
  (id, plan_id, user_id, meal_date, meal_type, variant_index, provider_meal_id, name, score, is_recommended, is_chosen)
values
  ('c1000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000001', 'c0c0c0c0-0000-0000-0000-00000000000a',
   pg_temp.d(-8), 'lunch', 0, 'OLD', 'OLD', 8, true, true),
  ('c1000000-0000-0000-0000-000000000002', '70000000-0000-0000-0000-000000000001', 'c0c0c0c0-0000-0000-0000-00000000000a',
   pg_temp.d(-7), 'lunch', 0, 'SOUP', 'SOUP', 8, true, true),
  ('c1000000-0000-0000-0000-000000000003', '70000000-0000-0000-0000-000000000001', 'c0c0c0c0-0000-0000-0000-00000000000a',
   pg_temp.d(-7), 'lunch', 1, 'SALAD', 'SALAD', 7, false, false),
  ('c1000000-0000-0000-0000-000000000004', '70000000-0000-0000-0000-000000000001', 'c0c0c0c0-0000-0000-0000-00000000000a',
   pg_temp.d(-7), 'dinner', 0, 'STEW', 'STEW', 8, true, true),
  ('c1000000-0000-0000-0000-000000000005', '70000000-0000-0000-0000-000000000001', 'c0c0c0c0-0000-0000-0000-00000000000a',
   pg_temp.d(-5), 'lunch', 0, 'RATED', 'RATED', 9, true, true),
  ('c2000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000002', 'c0c0c0c0-0000-0000-0000-00000000000a',
   pg_temp.d(0), 'lunch', 0, 'NOW', 'NOW', 8, true, true),
  ('c2000000-0000-0000-0000-000000000002', '70000000-0000-0000-0000-000000000002', 'c0c0c0c0-0000-0000-0000-00000000000a',
   pg_temp.d(2), 'lunch', 0, 'LATER', 'LATER', 8, true, true),
  ('c3000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000003', 'c0c0c0c0-0000-0000-0000-00000000000a',
   pg_temp.d(7), 'lunch', 0, 'RATED', 'RATED', 9, true, false),
  ('c3000000-0000-0000-0000-000000000002', '70000000-0000-0000-0000-000000000003', 'c0c0c0c0-0000-0000-0000-00000000000a',
   pg_temp.d(7), 'lunch', 1, 'ALT', 'ALT', 5, false, true),
  ('c4000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000004', 'c0c0c0c0-0000-0000-0000-00000000000a',
   pg_temp.d(14), 'lunch', 0, 'RATED', 'RATED', 9, true, false),
  ('c4000000-0000-0000-0000-000000000002', '70000000-0000-0000-0000-000000000004', 'c0c0c0c0-0000-0000-0000-00000000000a',
   pg_temp.d(14), 'lunch', 1, 'ALT', 'ALT', 5, false, true),
  ('c4000000-0000-0000-0000-000000000003', '70000000-0000-0000-0000-000000000004', 'c0c0c0c0-0000-0000-0000-00000000000a',
   pg_temp.d(15), 'lunch', 0, 'SOUP', 'SOUP', 8, true, true),
  ('c4000000-0000-0000-0000-000000000004', '70000000-0000-0000-0000-000000000004', 'c0c0c0c0-0000-0000-0000-00000000000a',
   pg_temp.d(15), 'dinner', 0, 'STEW', 'STEW', 8, true, true),
  ('c6000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000005', 'c0c0c0c0-0000-0000-0000-00000000000a',
   pg_temp.d(28), 'lunch', 0, 'SOUP', 'SOUP', 9, true, false),
  ('c6000000-0000-0000-0000-000000000002', '70000000-0000-0000-0000-000000000005', 'c0c0c0c0-0000-0000-0000-00000000000a',
   pg_temp.d(28), 'lunch', 1, 'SOUPALT', 'SOUPALT', 5, false, true),
  ('c7000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000006', 'c0c0c0c0-0000-0000-0000-00000000000a',
   pg_temp.d(35), 'dinner', 0, 'STEW', 'STEW', 9, true, false),
  ('c7000000-0000-0000-0000-000000000002', '70000000-0000-0000-0000-000000000006', 'c0c0c0c0-0000-0000-0000-00000000000a',
   pg_temp.d(35), 'dinner', 1, 'STEWALT', 'STEWALT', 5, false, true),
  ('c5000000-0000-0000-0000-000000000001', '71000000-0000-0000-0000-000000000001', 'c0c0c0c0-0000-0000-0000-00000000000b',
   pg_temp.d(-7), 'lunch', 0, 'SOUP', 'SOUP', 8, true, true);

insert into public.meal_ratings (option_id, user_id, rating) values
  ('c1000000-0000-0000-0000-000000000005', 'c0c0c0c0-0000-0000-0000-00000000000a', 1);

-- An upcoming week through the delivery route (T+21): lunch and dinner on T+21.
set local role service_role;
select pg_temp.send(21, '{"week":"t+21","v":"1"}',
  pg_temp.o(21, 'lunch', 0, 'UP1', 8, true), pg_temp.o(21, 'lunch', 1, 'UP2', 7, false),
  pg_temp.o(21, 'dinner', 0, 'UP3', 8, true));
reset role;

create temp table snap_chosen as
  select plan_id, meal_date, meal_type, provider_meal_id from public.plan_meal_options
   where user_id = 'c0c0c0c0-0000-0000-0000-00000000000a' and is_chosen
     and plan_id not in ('70000000-0000-0000-0000-000000000003', '70000000-0000-0000-0000-000000000005',
                         '70000000-0000-0000-0000-000000000006');

-- Privileges of the helper.
select function_privs_are('private', 'repick_unsaved_upcoming', array['uuid', 'text', 'text[]'], 'anon',
  array[]::text[], 'anon cannot execute private.repick_unsaved_upcoming');
select function_privs_are('private', 'repick_unsaved_upcoming', array['uuid', 'text', 'text[]'], 'authenticated',
  array[]::text[], 'authenticated cannot execute private.repick_unsaved_upcoming');
select function_privs_are('private', 'repick_unsaved_upcoming', array['uuid', 'text', 'text[]'], 'public',
  array[]::text[], 'PUBLIC cannot execute private.repick_unsaved_upcoming');

-- Recency before any mark: SOUP and STEW on T+15 are noted from T-7.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c0c0c0c0-0000-0000-0000-00000000000a","role":"authenticated"}', true);
select results_eq(
  $$ select option_id, last_planned_on from public.get_plan_recency('70000000-0000-0000-0000-000000000004')
      where option_id in ('c4000000-0000-0000-0000-000000000003', 'c4000000-0000-0000-0000-000000000004')
      order by option_id $$,
  $$ values ('c4000000-0000-0000-0000-000000000003'::uuid, pg_temp.d(-7)),
            ('c4000000-0000-0000-0000-000000000004'::uuid, pg_temp.d(-7)) $$,
  'recency: before the mark, SOUP and STEW are noted from T-7'
);

-- One meal: mark T-7 lunch (the window's first day).
select is(
  public.set_not_ordered('70000000-0000-0000-0000-000000000001', pg_temp.d(-7), 'lunch', true),
  1,
  'one meal: marking T-7 lunch returns 1'
);
select results_eq(
  $$ select * from pg_temp.marks('70000000-0000-0000-0000-000000000001') $$,
  $$ values (-7, 'lunch') $$,
  'one meal: T-7 lunch is marked'
);
select results_eq(
  $$ select option_id, last_planned_on from public.get_plan_recency('70000000-0000-0000-0000-000000000004')
      where option_id in ('c4000000-0000-0000-0000-000000000003', 'c4000000-0000-0000-0000-000000000004')
      order by option_id $$,
  $$ values ('c4000000-0000-0000-0000-000000000004'::uuid, pg_temp.d(-7)) $$,
  'recency: the marked SOUP of the saved plan gives no note; STEW of the same day still does'
);
select is(
  public.set_not_ordered('70000000-0000-0000-0000-000000000001', pg_temp.d(-7), 'lunch', true),
  1,
  'one meal: marking it again returns 1'
);
select is(
  (select count(*) from public.plan_not_ordered_slots where plan_id = '70000000-0000-0000-0000-000000000001'),
  1::bigint,
  'one meal: marking again adds no row'
);

-- A whole day: mark T-7, then unmark it.
select is(
  public.set_not_ordered('70000000-0000-0000-0000-000000000001', pg_temp.d(-7), null, true),
  2,
  'day: marking T-7 returns 2 (lunch and dinner)'
);
select results_eq(
  $$ select * from pg_temp.marks('70000000-0000-0000-0000-000000000001') $$,
  $$ values (-7, 'dinner'), (-7, 'lunch') $$,
  'day: both slots of T-7 are marked'
);
select is_empty(
  $$ select * from public.get_plan_recency('70000000-0000-0000-0000-000000000004')
      where option_id in ('c4000000-0000-0000-0000-000000000003', 'c4000000-0000-0000-0000-000000000004') $$,
  'recency: with T-7 marked, neither SOUP nor STEW gets a note'
);
select is(
  public.set_not_ordered('70000000-0000-0000-0000-000000000001', pg_temp.d(-7), null, false),
  2,
  'day: unmarking T-7 returns 2'
);
select is_empty(
  $$ select * from pg_temp.marks('70000000-0000-0000-0000-000000000001') $$,
  'day: unmarking the day removes every mark of T-7, including the single mark made before'
);

-- One meal: unmark.
select is(
  public.set_not_ordered('70000000-0000-0000-0000-000000000001', pg_temp.d(-7), 'dinner', true),
  1,
  'one meal: marking T-7 dinner returns 1'
);
select is(
  public.set_not_ordered('70000000-0000-0000-0000-000000000001', pg_temp.d(-7), 'dinner', false),
  1,
  'one meal: unmarking T-7 dinner returns 1'
);
select is_empty(
  $$ select * from pg_temp.marks('70000000-0000-0000-0000-000000000001') $$,
  'one meal: unmarking removes the row'
);

-- Cut-off.
select throws_ok(
  $$ select public.set_not_ordered('70000000-0000-0000-0000-000000000001', pg_temp.d(-8), 'lunch', true) $$,
  '55000', 'mark_locked',
  'cut-off: marking a meal on T-8 raises mark_locked'
);
select throws_ok(
  $$ select public.set_not_ordered('70000000-0000-0000-0000-000000000001', pg_temp.d(-8), null, false) $$,
  '55000', 'mark_locked',
  'cut-off: unmarking the day T-8 raises mark_locked'
);
select is(
  public.set_not_ordered('70000000-0000-0000-0000-000000000002', pg_temp.d(0), 'lunch', true),
  1,
  'cut-off: today (T) can be marked'
);
select is(
  public.set_not_ordered('70000000-0000-0000-0000-000000000002', pg_temp.d(2), null, true),
  1,
  'cut-off: a future day of the started week (T+2) can be marked'
);
select is(
  public.set_not_ordered(pg_temp.pid(21), pg_temp.d(21), 'lunch', true),
  1,
  'cut-off: a day of an upcoming week (T+21) can be marked'
);
select results_eq(
  $$ select * from pg_temp.marks('70000000-0000-0000-0000-000000000002') $$,
  $$ values (0, 'lunch'), (2, 'lunch') $$,
  'cut-off: the started week has T and T+2 marked'
);

-- not_found.
select throws_ok(
  $$ select public.set_not_ordered('7fffffff-0000-0000-0000-000000000000', pg_temp.d(-7), null, true) $$,
  'P0002', 'not_found',
  'not_found: an unknown plan'
);
select throws_ok(
  $$ select public.set_not_ordered('71000000-0000-0000-0000-000000000001', pg_temp.d(-7), 'lunch', true) $$,
  'P0002', 'not_found',
  'not_found: another user''s plan'
);
select throws_ok(
  $$ select public.set_not_ordered('70000000-0000-0000-0000-000000000001', pg_temp.d(-6), null, true) $$,
  'P0002', 'not_found',
  'not_found: a date the plan has no option on'
);
select throws_ok(
  $$ select public.set_not_ordered('70000000-0000-0000-0000-000000000001', pg_temp.d(-7), 'breakfast', true) $$,
  'P0002', 'not_found',
  'not_found: a meal type the plan does not offer on that date'
);
select throws_ok(
  $$ select public.set_not_ordered('70000000-0000-0000-0000-000000000001', pg_temp.d(-7), 'lunch', null) $$,
  '22004', null,
  'a null p_not_ordered raises 22004 instead of unmarking'
);
reset role;
select is_empty(
  $$ select 1 from public.plan_not_ordered_slots where plan_id = '71000000-0000-0000-0000-000000000001' $$,
  'not_found: the other user''s plan has no mark'
);

-- Marking a rated meal: RATED on T-5, rated 1/5, is offered by the unsaved T+7 and the saved T+14 plans.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c0c0c0c0-0000-0000-0000-00000000000a","role":"authenticated"}', true);
select is(
  public.set_not_ordered('70000000-0000-0000-0000-000000000001', pg_temp.d(-5), 'lunch', true),
  1,
  'rated meal: marking RATED on T-5 returns 1'
);
reset role;
select is_empty(
  $$ select 1 from public.meal_ratings where option_id = 'c1000000-0000-0000-0000-000000000005' $$,
  'rated meal: the mark deletes its rating'
);
select results_eq(
  $$ select * from pg_temp.chosen('70000000-0000-0000-0000-000000000003') $$,
  $$ values (7, 'lunch', 'RATED') $$,
  'rated meal: the unsaved upcoming plan is re-picked (RATED instead of ALT, as without the 1/5)'
);
select ok(
  (select saved_at is null from public.weekly_plans where id = '70000000-0000-0000-0000-000000000003'),
  'rated meal: the re-picked plan stays unsaved'
);
select results_eq(
  $$ select * from pg_temp.chosen('70000000-0000-0000-0000-000000000004') $$,
  $$ values (14, 'lunch', 'ALT'), (15, 'dinner', 'STEW'), (15, 'lunch', 'SOUP') $$,
  'rated meal: the saved upcoming plan keeps ALT'
);

-- rate_meal on the marked slot.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c0c0c0c0-0000-0000-0000-00000000000a","role":"authenticated"}', true);
select throws_ok(
  $$ select public.rate_meal('c1000000-0000-0000-0000-000000000005', 4::smallint) $$,
  '55000', 'not_rateable',
  'rate_meal: rating a marked meal raises not_rateable'
);
select throws_ok(
  $$ select public.rate_meal('c1000000-0000-0000-0000-000000000005', null) $$,
  '55000', 'not_rateable',
  'rate_meal: clearing the rating of a marked meal raises not_rateable'
);

-- Undo: the rating is not restored, the dish stays, and the meal can be rated again.
select is(
  public.set_not_ordered('70000000-0000-0000-0000-000000000001', pg_temp.d(-5), 'lunch', false),
  1,
  'undo: unmarking RATED on T-5 returns 1'
);
reset role;
select is_empty(
  $$ select 1 from public.meal_ratings where option_id = 'c1000000-0000-0000-0000-000000000005' $$,
  'undo: the deleted rating is not restored'
);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c0c0c0c0-0000-0000-0000-00000000000a","role":"authenticated"}', true);
select is(
  public.rate_meal('c1000000-0000-0000-0000-000000000005', 4::smallint),
  4::smallint,
  'undo: the unmarked meal can be rated again'
);
reset role;

-- A whole day with two rated meals: SOUP and STEW on T-7, rated 1/5, are offered by the unsaved T+28 and
-- T+35 plans. Marking the day deletes both ratings and re-picks both plans.
insert into public.meal_ratings (option_id, user_id, rating) values
  ('c1000000-0000-0000-0000-000000000002', 'c0c0c0c0-0000-0000-0000-00000000000a', 1),
  ('c1000000-0000-0000-0000-000000000004', 'c0c0c0c0-0000-0000-0000-00000000000a', 1);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c0c0c0c0-0000-0000-0000-00000000000a","role":"authenticated"}', true);
select is(
  public.set_not_ordered('70000000-0000-0000-0000-000000000001', pg_temp.d(-7), null, true),
  2,
  'rated day: marking T-7 with SOUP and STEW rated returns 2'
);
reset role;
select is_empty(
  $$ select 1 from public.meal_ratings
      where option_id in ('c1000000-0000-0000-0000-000000000002', 'c1000000-0000-0000-0000-000000000004') $$,
  'rated day: the day mark deletes both ratings'
);
select results_eq(
  $$ select * from pg_temp.chosen('70000000-0000-0000-0000-000000000005') $$,
  $$ values (28, 'lunch', 'SOUP') $$,
  'rated day: the unsaved plan offering SOUP is re-picked'
);
select results_eq(
  $$ select * from pg_temp.chosen('70000000-0000-0000-0000-000000000006') $$,
  $$ values (35, 'dinner', 'STEW') $$,
  'rated day: the unsaved plan offering STEW is re-picked'
);

-- Re-delivery of the upcoming week T+21 (changed payload, same slots plus a new one): the mark stays.
set local role service_role;
select is(
  pg_temp.send(21, '{"week":"t+21","v":"2"}',
    pg_temp.o(21, 'lunch', 0, 'UP1', 6, false), pg_temp.o(21, 'lunch', 1, 'UP2', 9, true),
    pg_temp.o(21, 'dinner', 0, 'UP3', 8, true), pg_temp.o(22, 'lunch', 0, 'UP4', 8, true)),
  pg_temp.pid(21),
  're-delivery: a changed re-send of the upcoming week returns its plan_id'
);
reset role;
select results_eq(
  $$ select * from pg_temp.marks(pg_temp.pid(21)) $$,
  $$ values (21, 'lunch') $$,
  're-delivery: the mark of T+21 lunch is kept'
);

-- A re-send that drops the marked slot keeps the mark stored; one that brings the slot back shows it again.
set local role service_role;
select is(
  pg_temp.send(21, '{"week":"t+21","v":"3"}',
    pg_temp.o(21, 'dinner', 0, 'UP3', 8, true), pg_temp.o(22, 'lunch', 0, 'UP4', 8, true)),
  pg_temp.pid(21),
  're-delivery: a re-send without T+21 lunch returns its plan_id'
);
reset role;
select results_eq(
  $$ select * from pg_temp.marks(pg_temp.pid(21)) $$,
  $$ values (21, 'lunch') $$,
  're-delivery: the mark of the dropped T+21 lunch is kept'
);
set local role service_role;
select is(
  pg_temp.send(21, '{"week":"t+21","v":"4"}',
    pg_temp.o(21, 'lunch', 0, 'UP1', 8, true), pg_temp.o(21, 'dinner', 0, 'UP3', 8, true),
    pg_temp.o(22, 'lunch', 0, 'UP4', 8, true)),
  pg_temp.pid(21),
  're-delivery: a re-send bringing T+21 lunch back returns its plan_id'
);
reset role;
select results_eq(
  $$ select m.day, m.meal_type from pg_temp.marks(pg_temp.pid(21)) m
      join public.plan_meal_options o
        on o.plan_id = pg_temp.pid(21) and o.meal_date = pg_temp.d(m.day) and o.meal_type = m.meal_type
       and o.is_chosen $$,
  $$ values (21, 'lunch') $$,
  're-delivery: the returned T+21 lunch is marked again'
);

-- No mark changed saved_at, and every chosen dish (except the re-picked and re-sent plans) is as before.
select results_eq(
  $$ select id, saved_at from public.weekly_plans
      where user_id = 'c0c0c0c0-0000-0000-0000-00000000000a' and id <> pg_temp.pid(21)
      order by week_start $$,
  $$ values ('70000000-0000-0000-0000-000000000001'::uuid, '2026-03-15 10:00+00'::timestamptz),
            ('70000000-0000-0000-0000-000000000002'::uuid, null::timestamptz),
            ('70000000-0000-0000-0000-000000000003'::uuid, null::timestamptz),
            ('70000000-0000-0000-0000-000000000004'::uuid, '2026-03-25 10:00+00'::timestamptz),
            ('70000000-0000-0000-0000-000000000005'::uuid, null::timestamptz),
            ('70000000-0000-0000-0000-000000000006'::uuid, null::timestamptz) $$,
  'saved_at: marks and unmarks leave saved_at as it was'
);
select ok(
  (select saved_at is null from public.weekly_plans where id = pg_temp.pid(21)),
  'saved_at: the marked upcoming plan stays unsaved'
);
select set_eq(
  $$ select plan_id, meal_date, meal_type, provider_meal_id from public.plan_meal_options
      where user_id = 'c0c0c0c0-0000-0000-0000-00000000000a' and is_chosen
        and plan_id not in ('70000000-0000-0000-0000-000000000003', '70000000-0000-0000-0000-000000000005',
                            '70000000-0000-0000-0000-000000000006', pg_temp.pid(21)) $$,
  $$ select * from snap_chosen where plan_id <> pg_temp.pid(21) $$,
  'undo: marking and unmarking leave every chosen dish in place'
);
select results_eq(
  $$ select * from pg_temp.chosen('70000000-0000-0000-0000-000000000002') $$,
  $$ values (0, 'lunch', 'NOW'), (2, 'lunch', 'LATER') $$,
  'marks keep the chosen dish of a marked slot'
);

select * from finish();
rollback;
