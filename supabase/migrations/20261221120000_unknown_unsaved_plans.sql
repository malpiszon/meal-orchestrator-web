-- S-02 (unknown-unsaved-plans): a plan whose week has started (week_start <= today in Europe/Warsaw) and
-- that was never saved (saved_at is null) is unknown: mo-web doesn't know what was ordered, so its
-- suggested picks are not the user's choices and its meals can't be rated
-- (context/changes/unknown-unsaved-plans/plan.md).
--
-- Rules:
-- - The state is derived, not stored: a started week can never be saved (choose_plan_option and
--   confirm_plan raise plan_locked), so saved_at is null on a started plan means it stays unknown.
-- - rate_meal raises not_rateable for a plan with saved_at is null, rating or clearing. A rateable meal has
--   meal_date <= today, so its week has started; saved_at alone decides.
-- - The ratings already stored on unknown plans are deleted once, below, and the owners' unsaved upcoming
--   plans that offer those meals are re-picked, as clearing a rating does. Afterwards unknown plans hold
--   no rating, so get_plan_ratings, pick_default_choices and "Last rated" need no filter of their own.
-- - Not-ordered marks (set_not_ordered) keep working on unknown plans.
--
-- rate_meal is redefined with the same signature and privileges from its latest definition
-- (20261219120000_not_ordered_marks.sql).

-- rate_meal: unchanged from 20261219120000_not_ordered_marks.sql except that a never-saved plan raises
-- not_rateable; saved_at is read from the plan row locked for share.
create or replace function public.rate_meal(p_option_id uuid, p_rating smallint)
returns smallint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_plan_id uuid;
  v_provider text;
  v_saved_at timestamptz;
  v_provider_meal_id text;
  v_meal_date date;
  v_meal_type text;
  v_is_chosen boolean;
  v_today date := private.warsaw_today();
  v_rating smallint;
begin
  select p.user_id, p.id, p.provider, p.saved_at, o.provider_meal_id, o.meal_date, o.meal_type, o.is_chosen
    into v_user_id, v_plan_id, v_provider, v_saved_at, v_provider_meal_id, v_meal_date, v_meal_type, v_is_chosen
    from public.plan_meal_options o
    join public.weekly_plans p
      on p.id = o.plan_id
   where o.id = p_option_id
     and p.user_id = auth.uid()
     for share of p;

  if v_user_id is null then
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

  if p_rating is null then
    delete from public.meal_ratings where option_id = p_option_id;
    v_rating := null;
  else
    insert into public.meal_ratings as r (option_id, user_id, rating, rated_at)
    values (p_option_id, v_user_id, p_rating, now())
    on conflict (option_id) do update
      set rating = excluded.rating,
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

-- One-off cleanup: delete every rating on an unknown plan, then re-pick each owner's unsaved upcoming plans
-- (of the same provider) that offer a meal whose rating was deleted.
do $$
declare
  v_row record;
begin
  for v_row in
    with deleted as (
      delete from public.meal_ratings r
       using public.plan_meal_options o, public.weekly_plans p
       where r.option_id = o.id
         and p.id = o.plan_id
         and p.saved_at is null
         and p.week_start <= private.warsaw_today()
      returning p.user_id, p.provider, o.provider_meal_id
    )
    select d.user_id, d.provider, array_agg(distinct d.provider_meal_id) as provider_meal_ids
      from deleted d
     group by d.user_id, d.provider
     order by d.user_id, d.provider
  loop
    perform private.repick_unsaved_upcoming(v_row.user_id, v_row.provider, v_row.provider_meal_ids);
  end loop;
end;
$$;
