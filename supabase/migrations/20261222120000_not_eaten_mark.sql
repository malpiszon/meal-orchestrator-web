-- S-03 (didnt-eat-mark): the user marks a chosen meal they didn't have as not eaten, next to the five ratings
-- (context/changes/didnt-eat-mark/plan.md).
--
-- Rules:
-- - The mark lives in meal_ratings, one row per option: a row is either a rating (rating 1-5) or a mark
--   (rating null, not_eaten true), never both or neither. So a mark replaces a rating and a rating replaces
--   a mark. For a mark, rated_at is when it was marked.
-- - A meal can be marked exactly when it can be rated: the caller's own saved plan, the chosen option, a slot
--   not marked not ordered, today - 7 <= meal_date <= today in Europe/Warsaw. rate_meal and mark_not_eaten
--   share these checks in private.lock_rateable_meal.
-- - The mark is not a rating: get_plan_ratings and pick_default_choices skip it, so the meal's latest real
--   rating still counts. A replaced rating changes the suggested picks, so marking re-picks the unsaved
--   upcoming plans that offer the meal, as rating does.
-- - get_plan_recency ignores a history meal marked not eaten: it was not had.
-- - rate_meal with a null rating clears a mark as it clears a rating. set_not_ordered is unchanged: it
--   deletes the meal_ratings rows of the marked slots, marks included.
-- - The only write paths are the security definer functions; users have no table grants for writes.
--
-- rate_meal, get_plan_ratings, pick_default_choices and get_plan_recency are redefined with the same
-- signatures and privileges from their latest definitions (20261221120000_unknown_unsaved_plans.sql,
-- 20261008120000_meal_ratings.sql, 20261008180000_rating_ordered_defaults.sql and
-- 20261219120000_not_ordered_marks.sql).

alter table public.meal_ratings
  alter column rating drop not null,
  add column not_eaten boolean not null default false,
  add constraint meal_ratings_rating_or_not_eaten check ((rating is null) = not_eaten);

-- lock_rateable_meal: check that the caller can rate the option p_option_id or mark it not eaten, and lock
-- its plan row for share (so a concurrent set_not_ordered either sees the new row and deletes it, or its
-- mark is seen here). Returns the plan's user and provider and the option's provider_meal_id. Raises
-- not_found (P0002) for a missing option or one of another user, not_rateable (55000) for a never-saved plan,
-- an option that is not chosen, a meal_date outside today - 7 .. today in Europe/Warsaw, or a slot marked not
-- ordered. The checks of rate_meal (20261221120000_unknown_unsaved_plans.sql), moved here unchanged. Only
-- security definer functions call it.
create or replace function private.lock_rateable_meal(
  p_option_id uuid,
  out o_user_id uuid,
  out o_provider text,
  out o_provider_meal_id text
)
language plpgsql
set search_path = ''
as $$
declare
  v_plan_id uuid;
  v_saved_at timestamptz;
  v_meal_date date;
  v_meal_type text;
  v_is_chosen boolean;
  v_today date := private.warsaw_today();
begin
  select p.user_id, p.id, p.provider, p.saved_at, o.provider_meal_id, o.meal_date, o.meal_type, o.is_chosen
    into o_user_id, v_plan_id, o_provider, v_saved_at, o_provider_meal_id, v_meal_date, v_meal_type, v_is_chosen
    from public.plan_meal_options o
    join public.weekly_plans p
      on p.id = o.plan_id
   where o.id = p_option_id
     and p.user_id = auth.uid()
     for share of p;

  if o_user_id is null then
    raise exception using errcode = 'P0002', message = 'not_found';
  end if;

  if v_saved_at is null or not v_is_chosen or v_meal_date < v_today - 7 or v_meal_date > v_today
     or exists (
       select 1
         from public.plan_not_ordered_slots m
        where m.plan_id = v_plan_id
          and m.meal_date = v_meal_date
          and m.meal_type = v_meal_type
     ) then
    raise exception using errcode = '55000', message = 'not_rateable';
  end if;
end;
$$;

revoke execute on function private.lock_rateable_meal(uuid) from public, anon, authenticated;

-- rate_meal: unchanged from 20261221120000_unknown_unsaved_plans.sql except that the checks and the lock moved
-- to private.lock_rateable_meal and a rating replaces a not-eaten mark. A null rating deletes the row,
-- whether it is a rating or a mark.
create or replace function public.rate_meal(p_option_id uuid, p_rating smallint)
returns smallint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_provider text;
  v_provider_meal_id text;
  v_rating smallint;
begin
  select m.o_user_id, m.o_provider, m.o_provider_meal_id
    into v_user_id, v_provider, v_provider_meal_id
    from private.lock_rateable_meal(p_option_id) m;

  if p_rating is null then
    delete from public.meal_ratings where option_id = p_option_id;
    v_rating := null;
  else
    insert into public.meal_ratings as r (option_id, user_id, rating, rated_at)
    values (p_option_id, v_user_id, p_rating, now())
    on conflict (option_id) do update
      set rating = excluded.rating,
          not_eaten = false,
          rated_at = excluded.rated_at
    returning r.rating into v_rating;
  end if;

  -- The rated meal's own week has started (meal_date <= today), so it is never among these plans.
  perform private.repick_unsaved_upcoming(v_user_id, v_provider, array[v_provider_meal_id]);

  return v_rating;
end;
$$;

revoke execute on function public.rate_meal(uuid, smallint) from public, anon;
grant execute on function public.rate_meal(uuid, smallint) to authenticated;

-- mark_not_eaten: mark the chosen option p_option_id as not eaten, replacing its rating if it has one. Marking
-- again only refreshes rated_at; rate_meal with a null rating clears the mark. Raises not_found and
-- not_rateable as rate_meal does (private.lock_rateable_meal).
create or replace function public.mark_not_eaten(p_option_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_provider text;
  v_provider_meal_id text;
begin
  select m.o_user_id, m.o_provider, m.o_provider_meal_id
    into v_user_id, v_provider, v_provider_meal_id
    from private.lock_rateable_meal(p_option_id) m;

  insert into public.meal_ratings (option_id, user_id, rating, not_eaten, rated_at)
  values (p_option_id, v_user_id, null, true, now())
  on conflict (option_id) do update
    set rating = null,
        not_eaten = true,
        rated_at = excluded.rated_at;

  -- As in rate_meal: a replaced rating no longer counts, so the suggested picks may change.
  perform private.repick_unsaved_upcoming(v_user_id, v_provider, array[v_provider_meal_id]);
end;
$$;

revoke execute on function public.mark_not_eaten(uuid) from public, anon;
grant execute on function public.mark_not_eaten(uuid) to authenticated;

-- get_plan_ratings: unchanged from 20261008120000_meal_ratings.sql except that not-eaten marks are skipped, so
-- a mark does not hide an earlier rating.
create or replace function public.get_plan_ratings(p_plan_id uuid)
returns table (option_id uuid, rating smallint)
language sql
stable
security invoker
set search_path = ''
as $$
  select distinct on (o.id) o.id as option_id, r.rating
    from public.weekly_plans p
    join public.plan_meal_options o
      on o.plan_id = p.id
    join public.plan_meal_options h
      on h.user_id = o.user_id
     and h.provider_meal_id = o.provider_meal_id
     and h.is_chosen
     and h.meal_date < o.meal_date
    join public.weekly_plans hp
      on hp.id = h.plan_id
     and hp.user_id = p.user_id
     and hp.provider = p.provider
    join public.meal_ratings r
      on r.option_id = h.id
     and not r.not_eaten
   where p.id = p_plan_id
   order by o.id, h.meal_date desc, r.rated_at desc;
$$;

revoke execute on function public.get_plan_ratings(uuid) from public, anon;
grant execute on function public.get_plan_ratings(uuid) to authenticated;

-- pick_default_choices: unchanged from 20261008180000_rating_ordered_defaults.sql except that not-eaten marks
-- are skipped, as in get_plan_ratings.
create or replace function public.pick_default_choices(p_plan_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  with ratings as (
    -- As get_plan_ratings, for the plan's user.
    select distinct on (o.id) o.id as option_id, r.rating
      from public.weekly_plans p
      join public.plan_meal_options o
        on o.plan_id = p.id
      join public.plan_meal_options h
        on h.user_id = p.user_id
       and h.provider_meal_id = o.provider_meal_id
       and h.is_chosen
       and h.meal_date < o.meal_date
      join public.weekly_plans hp
        on hp.id = h.plan_id
       and hp.user_id = p.user_id
       and hp.provider = p.provider
      join public.meal_ratings r
        on r.option_id = h.id
       and not r.not_eaten
     where p.id = p_plan_id
     order by o.id, h.meal_date desc, r.rated_at desc
  ),
  picks as (
    select distinct on (o.meal_date, o.meal_type) o.id
      from public.plan_meal_options o
      left join ratings rt
        on rt.option_id = o.id
     where o.plan_id = p_plan_id
       and not exists (
         select 1
           from public.plan_meal_options c
          where c.plan_id = o.plan_id
            and c.meal_date = o.meal_date
            and c.meal_type = o.meal_type
            and c.is_chosen
       )
     order by o.meal_date, o.meal_type,
              public.adjusted_score(o.score, rt.rating) desc, o.score desc, o.variant_index asc
  )
  update public.plan_meal_options
     set is_chosen = true
   where id in (select id from picks);
$$;

revoke execute on function public.pick_default_choices(uuid) from public, anon, authenticated;

-- get_plan_recency: unchanged from 20261219120000_not_ordered_marks.sql except for the second not exists: a
-- history meal marked not eaten was not had, so it gives no note.
create or replace function public.get_plan_recency(p_plan_id uuid)
returns table (option_id uuid, last_planned_on date)
language sql
stable
security invoker
set search_path = ''
as $$
  select o.id as option_id, max(h.meal_date) as last_planned_on
    from public.weekly_plans p
    join public.plan_meal_options o
      on o.plan_id = p.id
    join public.plan_meal_options h
      on h.user_id = o.user_id
     and h.provider_meal_id = o.provider_meal_id
     and h.is_chosen
     and h.meal_date < o.meal_date
    join public.weekly_plans hp
      on hp.id = h.plan_id
     and hp.user_id = p.user_id
     and hp.provider = p.provider
     and hp.saved_at is not null
   where p.id = p_plan_id
     and not exists (
       select 1
         from public.plan_not_ordered_slots m
        where m.plan_id = h.plan_id
          and m.meal_date = h.meal_date
          and m.meal_type = h.meal_type
     )
     and not exists (
       select 1
         from public.meal_ratings r
        where r.option_id = h.id
          and r.not_eaten
     )
   group by o.id;
$$;

revoke execute on function public.get_plan_recency(uuid) from public, anon;
grant execute on function public.get_plan_recency(uuid) to authenticated;
