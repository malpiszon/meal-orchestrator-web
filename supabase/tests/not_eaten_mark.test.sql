-- S-03 (didnt-eat-mark): pins the not-eaten mark (context/changes/didnt-eat-mark/plan.md), with today pinned
-- to 2026-03-30 (T), a date the real one never matches. The expected values come from the plan's rules, not
-- from the functions:
-- - mark_not_eaten stores a mark, a mark and a rating replace each other, marking twice is fine, and
--   rate_meal with null clears a mark;
-- - the rating rules apply: T-7 and T can be marked, T-8 and T+1 can't, nor can an option that is not chosen,
--   a meal of a never-saved started week or a slot marked not ordered; an unknown option is not_found
--   (another user's is in second_user_isolation.test.sql);
-- - a mark is not a rating: get_plan_ratings and the suggested picks use the latest real rating, and a
--   replaced rating re-picks the unsaved upcoming week;
-- - get_plan_recency ignores a meal marked not eaten;
-- - set_not_ordered deletes the mark;
-- - a meal_ratings row is a rating or a mark, never both or neither.
-- Fixture dates are fixed: pg_temp.d(n) is T + n days. Run with `npx supabase test db`.
begin;
select plan(40);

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

-- The stored rating or mark of an option; no row when it has neither.
create function pg_temp.stored(p_option uuid) returns table (rating int, not_eaten boolean)
language sql stable as $$
  select r.rating::int, r.not_eaten from public.meal_ratings r where r.option_id = p_option
$$;

-- The dish picked for p_type on T+7, in the unsaved upcoming week.
create function pg_temp.picked(p_type text) returns text
language sql stable as $$
  select o.provider_meal_id from public.plan_meal_options o
   where o.plan_id = '80000000-0000-0000-0000-000000000005' and o.meal_type = p_type and o.is_chosen
$$;

insert into auth.users (id, email) values
  ('d0d0d0d0-0000-0000-0000-0000000000a1', 'example-not-eaten@test.local');

-- 80..01 (T-14) and 80..02 (T-8) started and saved: EATEN on T-14 and T-7, FIVE on T-10 (rated 5/5) and T-6,
-- ONCE only on T-5, EDGE8, EDGE7 and GONE for the window and the not-ordered slot. 80..03 started T, saved:
-- NOW on T, EATEN and ONCE offered on T, NEXT on T+1. 80..04 started T-3, never saved. 80..05 upcoming (T+7),
-- unsaved: FIVE (MO's score 5) or ALT (9), with FIVE picked for its 5/5; ONCE (9) or LOW (5).
insert into public.weekly_plans (id, user_id, provider, week_start, week_end, raw_payload, saved_at) values
  ('80000000-0000-0000-0000-000000000001', 'd0d0d0d0-0000-0000-0000-0000000000a1', 'ntfy',
   pg_temp.d(-14), pg_temp.d(-10), '{}', '2026-03-15 10:00+00'),
  ('80000000-0000-0000-0000-000000000002', 'd0d0d0d0-0000-0000-0000-0000000000a1', 'ntfy',
   pg_temp.d(-8), pg_temp.d(-4), '{}', '2026-03-21 10:00+00'),
  ('80000000-0000-0000-0000-000000000003', 'd0d0d0d0-0000-0000-0000-0000000000a1', 'ntfy',
   pg_temp.d(0), pg_temp.d(4), '{}', '2026-03-29 10:00+00'),
  ('80000000-0000-0000-0000-000000000004', 'd0d0d0d0-0000-0000-0000-0000000000a1', 'ntfy',
   pg_temp.d(-3), pg_temp.d(-1), '{}', null),
  ('80000000-0000-0000-0000-000000000005', 'd0d0d0d0-0000-0000-0000-0000000000a1', 'ntfy',
   pg_temp.d(7), pg_temp.d(11), '{}', null);

insert into public.plan_meal_options
  (id, plan_id, user_id, meal_date, meal_type, variant_index, provider_meal_id, name, score, is_recommended, is_chosen)
values
  ('d1000000-0000-0000-0000-000000000001', '80000000-0000-0000-0000-000000000001', 'd0d0d0d0-0000-0000-0000-0000000000a1',
   pg_temp.d(-14), 'lunch', 0, 'EATEN', 'EATEN', 8, true, true),
  ('d1000000-0000-0000-0000-000000000002', '80000000-0000-0000-0000-000000000001', 'd0d0d0d0-0000-0000-0000-0000000000a1',
   pg_temp.d(-10), 'lunch', 0, 'FIVE', 'FIVE', 8, true, true),
  ('d2000000-0000-0000-0000-000000000001', '80000000-0000-0000-0000-000000000002', 'd0d0d0d0-0000-0000-0000-0000000000a1',
   pg_temp.d(-8), 'lunch', 0, 'EDGE8', 'EDGE8', 8, true, true),
  ('d2000000-0000-0000-0000-000000000002', '80000000-0000-0000-0000-000000000002', 'd0d0d0d0-0000-0000-0000-0000000000a1',
   pg_temp.d(-7), 'lunch', 0, 'EDGE7', 'EDGE7', 8, true, true),
  ('d2000000-0000-0000-0000-000000000003', '80000000-0000-0000-0000-000000000002', 'd0d0d0d0-0000-0000-0000-0000000000a1',
   pg_temp.d(-7), 'lunch', 1, 'OFFERED', 'OFFERED', 7, false, false),
  ('d2000000-0000-0000-0000-000000000004', '80000000-0000-0000-0000-000000000002', 'd0d0d0d0-0000-0000-0000-0000000000a1',
   pg_temp.d(-7), 'dinner', 0, 'EATEN', 'EATEN', 8, true, true),
  ('d2000000-0000-0000-0000-000000000005', '80000000-0000-0000-0000-000000000002', 'd0d0d0d0-0000-0000-0000-0000000000a1',
   pg_temp.d(-6), 'lunch', 0, 'FIVE', 'FIVE', 8, true, true),
  ('d2000000-0000-0000-0000-000000000006', '80000000-0000-0000-0000-000000000002', 'd0d0d0d0-0000-0000-0000-0000000000a1',
   pg_temp.d(-5), 'lunch', 0, 'ONCE', 'ONCE', 8, true, true),
  ('d2000000-0000-0000-0000-000000000007', '80000000-0000-0000-0000-000000000002', 'd0d0d0d0-0000-0000-0000-0000000000a1',
   pg_temp.d(-4), 'lunch', 0, 'GONE', 'GONE', 8, true, true),
  ('d3000000-0000-0000-0000-000000000001', '80000000-0000-0000-0000-000000000003', 'd0d0d0d0-0000-0000-0000-0000000000a1',
   pg_temp.d(0), 'lunch', 0, 'NOW', 'NOW', 8, true, true),
  ('d3000000-0000-0000-0000-000000000002', '80000000-0000-0000-0000-000000000003', 'd0d0d0d0-0000-0000-0000-0000000000a1',
   pg_temp.d(0), 'dinner', 0, 'EATEN', 'EATEN', 8, true, true),
  ('d3000000-0000-0000-0000-000000000003', '80000000-0000-0000-0000-000000000003', 'd0d0d0d0-0000-0000-0000-0000000000a1',
   pg_temp.d(0), 'dinner', 1, 'ONCE', 'ONCE', 7, false, false),
  ('d3000000-0000-0000-0000-000000000004', '80000000-0000-0000-0000-000000000003', 'd0d0d0d0-0000-0000-0000-0000000000a1',
   pg_temp.d(1), 'lunch', 0, 'NEXT', 'NEXT', 8, true, true),
  ('d4000000-0000-0000-0000-000000000001', '80000000-0000-0000-0000-000000000004', 'd0d0d0d0-0000-0000-0000-0000000000a1',
   pg_temp.d(-2), 'lunch', 0, 'UNSAVED', 'UNSAVED', 8, true, true),
  ('d5000000-0000-0000-0000-000000000001', '80000000-0000-0000-0000-000000000005', 'd0d0d0d0-0000-0000-0000-0000000000a1',
   pg_temp.d(7), 'lunch', 0, 'FIVE', 'FIVE', 5, false, true),
  ('d5000000-0000-0000-0000-000000000002', '80000000-0000-0000-0000-000000000005', 'd0d0d0d0-0000-0000-0000-0000000000a1',
   pg_temp.d(7), 'lunch', 1, 'ALT', 'ALT', 9, true, false),
  ('d5000000-0000-0000-0000-000000000003', '80000000-0000-0000-0000-000000000005', 'd0d0d0d0-0000-0000-0000-0000000000a1',
   pg_temp.d(7), 'dinner', 0, 'ONCE', 'ONCE', 9, true, true),
  ('d5000000-0000-0000-0000-000000000004', '80000000-0000-0000-0000-000000000005', 'd0d0d0d0-0000-0000-0000-0000000000a1',
   pg_temp.d(7), 'dinner', 1, 'LOW', 'LOW', 5, false, false);

insert into public.meal_ratings (option_id, user_id, rating) values
  ('d1000000-0000-0000-0000-000000000002', 'd0d0d0d0-0000-0000-0000-0000000000a1', 5);

-- Privileges of the helper.
select function_privs_are('private', 'lock_rateable_meal', array['uuid'], 'anon', array[]::text[],
  'anon cannot execute private.lock_rateable_meal');
select function_privs_are('private', 'lock_rateable_meal', array['uuid'], 'authenticated', array[]::text[],
  'authenticated cannot execute private.lock_rateable_meal');
select function_privs_are('private', 'lock_rateable_meal', array['uuid'], 'public', array[]::text[],
  'PUBLIC cannot execute private.lock_rateable_meal');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"d0d0d0d0-0000-0000-0000-0000000000a1","role":"authenticated"}', true);

-- Recency before any mark: EATEN from its latest occurrence, T-7, and ONCE from T-5.
select results_eq(
  $$ select option_id, last_planned_on from public.get_plan_recency('80000000-0000-0000-0000-000000000003')
      order by option_id $$,
  $$ values ('d3000000-0000-0000-0000-000000000002'::uuid, pg_temp.d(-7)),
            ('d3000000-0000-0000-0000-000000000003'::uuid, pg_temp.d(-5)) $$,
  'recency: before the marks, EATEN is noted from T-7 and ONCE from T-5'
);

-- Marking, marking again, rating over a mark, marking over a rating, clearing: NOW, on today (T).
select lives_ok(
  $$ select public.mark_not_eaten('d3000000-0000-0000-0000-000000000001') $$,
  'mark: marking today''s meal succeeds'
);
select results_eq(
  $$ select * from pg_temp.stored('d3000000-0000-0000-0000-000000000001') $$,
  $$ values (null::int, true) $$,
  'mark: the row is a mark without a rating'
);
-- Backdate the stored rated_at, so marking again must refresh it to now().
reset role;
update public.meal_ratings set rated_at = now() - interval '1 day' where option_id = 'd3000000-0000-0000-0000-000000000001';
set local role authenticated;
select lives_ok(
  $$ select public.mark_not_eaten('d3000000-0000-0000-0000-000000000001') $$,
  'mark: marking a marked meal again succeeds'
);
select results_eq(
  $$ select rating::int, not_eaten, rated_at from public.meal_ratings where option_id = 'd3000000-0000-0000-0000-000000000001' $$,
  $$ values (null::int, true, now()) $$,
  'mark: marking again keeps one row, a mark, and refreshes rated_at'
);
select is(
  public.rate_meal('d3000000-0000-0000-0000-000000000001', 4::smallint),
  4::smallint,
  'replace: rating a marked meal succeeds'
);
select results_eq(
  $$ select * from pg_temp.stored('d3000000-0000-0000-0000-000000000001') $$,
  $$ values (4, false) $$,
  'replace: the rating replaces the mark'
);
select lives_ok(
  $$ select public.mark_not_eaten('d3000000-0000-0000-0000-000000000001') $$,
  'replace: marking a rated meal succeeds'
);
select results_eq(
  $$ select * from pg_temp.stored('d3000000-0000-0000-0000-000000000001') $$,
  $$ values (null::int, true) $$,
  'replace: the mark replaces the rating'
);
select is(
  public.rate_meal('d3000000-0000-0000-0000-000000000001', null),
  null::smallint,
  'clear: rate_meal with null on a marked meal returns null'
);
select is_empty(
  $$ select * from pg_temp.stored('d3000000-0000-0000-0000-000000000001') $$,
  'clear: rate_meal with null deletes the mark'
);

-- The window's other end and what can't be marked.
select lives_ok(
  $$ select public.mark_not_eaten('d2000000-0000-0000-0000-000000000002') $$,
  'window: marking the chosen meal of T-7 succeeds'
);
select throws_ok(
  $$ select public.mark_not_eaten('d3000000-0000-0000-0000-000000000004') $$,
  '55000', 'not_rateable',
  'window: marking a meal of T+1 raises not_rateable'
);
select throws_ok(
  $$ select public.mark_not_eaten('d2000000-0000-0000-0000-000000000001') $$,
  '55000', 'not_rateable',
  'window: marking a meal of T-8 raises not_rateable'
);
select throws_ok(
  $$ select public.mark_not_eaten('d2000000-0000-0000-0000-000000000003') $$,
  '55000', 'not_rateable',
  'refused: marking an option that is not chosen raises not_rateable'
);
select throws_ok(
  $$ select public.mark_not_eaten('d4000000-0000-0000-0000-000000000001') $$,
  '55000', 'not_rateable',
  'refused: marking a meal of a never-saved started week raises not_rateable'
);
select throws_ok(
  $$ select public.mark_not_eaten('00000000-0000-0000-0000-000000000000') $$,
  'P0002', 'not_found',
  'refused: marking an unknown option raises not_found'
);

-- A slot marked not ordered: the not-ordered mark deletes the not-eaten one and refuses a new one.
select lives_ok(
  $$ select public.mark_not_eaten('d2000000-0000-0000-0000-000000000007') $$,
  'not ordered: marking GONE not eaten succeeds'
);
select is(
  public.set_not_ordered('80000000-0000-0000-0000-000000000002', pg_temp.d(-4), 'lunch', true),
  1,
  'not ordered: marking GONE not ordered returns 1'
);
select is_empty(
  $$ select * from pg_temp.stored('d2000000-0000-0000-0000-000000000007') $$,
  'not ordered: set_not_ordered deletes the not-eaten mark'
);
select throws_ok(
  $$ select public.mark_not_eaten('d2000000-0000-0000-0000-000000000007') $$,
  '55000', 'not_rateable',
  'not ordered: marking the slot not eaten raises not_rateable'
);

-- FIVE, rated 5/5 on T-10: a 1/5 on T-6 takes over, and the mark that replaces it brings the 5/5 back.
select is(
  public.rate_meal('d2000000-0000-0000-0000-000000000005', 1::smallint),
  1::smallint,
  'earlier rating: rating FIVE 1/5 on T-6 succeeds'
);
select is(pg_temp.picked('lunch'), 'ALT',
  'earlier rating: with the 1/5, the unsaved upcoming week picks ALT');
select lives_ok(
  $$ select public.mark_not_eaten('d2000000-0000-0000-0000-000000000005') $$,
  'earlier rating: marking FIVE on T-6 not eaten succeeds'
);
select results_eq(
  $$ select option_id, rating from public.get_plan_ratings('80000000-0000-0000-0000-000000000005') $$,
  $$ values ('d5000000-0000-0000-0000-000000000001'::uuid, 5::smallint) $$,
  'earlier rating: get_plan_ratings returns the 5 of T-10 despite the later mark'
);
select is(pg_temp.picked('lunch'), 'FIVE',
  'earlier rating: the unsaved upcoming week is re-picked and FIVE comes first again');

-- ONCE, rated only on T-5: the mark leaves it without a rating.
select is(
  public.rate_meal('d2000000-0000-0000-0000-000000000006', 1::smallint),
  1::smallint,
  'only rating: rating ONCE 1/5 on T-5 succeeds'
);
select is(pg_temp.picked('dinner'), 'LOW',
  'only rating: with the 1/5, the unsaved upcoming week picks LOW');
select lives_ok(
  $$ select public.mark_not_eaten('d2000000-0000-0000-0000-000000000006') $$,
  'only rating: marking ONCE on T-5 not eaten succeeds'
);
select results_eq(
  $$ select option_id, rating from public.get_plan_ratings('80000000-0000-0000-0000-000000000005') $$,
  $$ values ('d5000000-0000-0000-0000-000000000001'::uuid, 5::smallint) $$,
  'only rating: get_plan_ratings has no row for ONCE any more'
);
select is(pg_temp.picked('dinner'), 'ONCE',
  'only rating: the unsaved upcoming week is re-picked by MO''s score (ONCE)');

-- Recency: EATEN was had on T-14 and not eaten on T-7; ONCE's only occurrence (T-5) is not eaten.
select lives_ok(
  $$ select public.mark_not_eaten('d2000000-0000-0000-0000-000000000004') $$,
  'recency: marking EATEN on T-7 not eaten succeeds'
);
select results_eq(
  $$ select option_id, last_planned_on from public.get_plan_recency('80000000-0000-0000-0000-000000000003')
      order by option_id $$,
  $$ values ('d3000000-0000-0000-0000-000000000002'::uuid, pg_temp.d(-14)) $$,
  'recency: EATEN on T is noted from T-14, and ONCE gets no note'
);
reset role;

select set_eq(
  $$ select option_id from public.meal_ratings
      where user_id = 'd0d0d0d0-0000-0000-0000-0000000000a1' and not_eaten $$,
  $$ values ('d2000000-0000-0000-0000-000000000002'::uuid), ('d2000000-0000-0000-0000-000000000004'::uuid),
            ('d2000000-0000-0000-0000-000000000005'::uuid), ('d2000000-0000-0000-0000-000000000006'::uuid) $$,
  'only the accepted marks are stored; the refused calls stored nothing'
);

-- A row is a rating or a mark (written as the table owner; EATEN on T-14 has no row).
select throws_ok(
  $$ insert into public.meal_ratings (option_id, user_id, rating, not_eaten)
     values ('d1000000-0000-0000-0000-000000000001', 'd0d0d0d0-0000-0000-0000-0000000000a1', 4, true) $$,
  '23514', 'new row for relation "meal_ratings" violates check constraint "meal_ratings_rating_or_not_eaten"',
  'check: a row with a rating and the mark is refused'
);
select throws_ok(
  $$ insert into public.meal_ratings (option_id, user_id, rating, not_eaten)
     values ('d1000000-0000-0000-0000-000000000001', 'd0d0d0d0-0000-0000-0000-0000000000a1', null, false) $$,
  '23514', 'new row for relation "meal_ratings" violates check constraint "meal_ratings_rating_or_not_eaten"',
  'check: a row with neither a rating nor the mark is refused'
);

select * from finish();
rollback;
