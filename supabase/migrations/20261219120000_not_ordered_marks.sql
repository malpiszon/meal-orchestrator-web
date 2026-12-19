-- S-01 (no-order-day): the user marks a single meal, or a whole day, of a plan as not ordered, and can undo
-- the mark (context/changes/no-order-day/plan.md).
--
-- Rules:
-- - A mark belongs to a slot (plan_id, meal_date, meal_type), not to an option row: a re-delivery of an
--   upcoming week deletes and re-creates the option rows but keeps the plan row, so the marks survive it. A
--   mark of a slot a re-send no longer offers stays stored and shows nowhere; a re-send that brings the slot
--   back brings the mark back.
-- - A marked slot counts as no meal. It keeps its chosen option (is_chosen), so undo brings back the dish
--   that was chosen; marking and unmarking never change is_chosen or saved_at (a mark records the order,
--   it does not save the plan).
-- - A day mark is every slot of the day: set_not_ordered with a null meal type marks or unmarks each slot
--   of that date, including slots marked one by one before.
-- - Cut-off: a slot can be marked or unmarked while meal_date >= today - 7 in Europe/Warsaw, the start of
--   the rating window; future and upcoming days always can. Older days raise mark_locked.
-- - Marking deletes the ratings in the marked slots, so a marked slot never has a rating, and rate_meal
--   refuses a marked slot (not_rateable). get_plan_ratings, pick_default_choices and "Last rated" therefore
--   need no filter of their own. Undo does not restore a deleted rating.
-- - A deleted rating changes the suggested picks, so marking re-picks the user's unsaved upcoming plans that
--   offer a meal whose rating was deleted, exactly as clearing a rating does. That re-pick moves out of
--   rate_meal into private.repick_unsaved_upcoming, which both call. Ratings only exist for meal_date <=
--   today, a started week, so the re-pick never touches the marked meal's own plan.
-- - get_plan_recency ignores a history meal whose slot is marked: it was not had.
-- - The only write path is set_not_ordered(), a security definer function that checks ownership, the slot
--   and the cut-off itself; users have no table grants for writes.
--
-- rate_meal and get_plan_recency are redefined with the same signatures and privileges from their latest
-- definitions (20261010120000_warsaw_today_helper.sql and 20261007120000_recency_saved_plans_only.sql).

create table public.plan_not_ordered_slots (
  plan_id uuid not null references public.weekly_plans on delete cascade,
  user_id uuid not null,
  meal_date date not null,
  meal_type text not null,
  marked_at timestamptz not null default now(),
  primary key (plan_id, meal_date, meal_type)
);

alter table public.plan_not_ordered_slots enable row level security;

create policy "plan_not_ordered_slots_select_own_authenticated"
  on public.plan_not_ordered_slots
  for select
  to authenticated
  using (user_id = (select auth.uid()));

revoke insert, update, delete, truncate on table public.plan_not_ordered_slots from anon, authenticated;

-- repick_unsaved_upcoming: re-pick every plan of p_user_id and p_provider that is not saved, has not started
-- (week_start > today) and offers any of p_provider_meal_ids: its chosen rows are cleared and
-- pick_default_choices picks again. The loop of rate_meal (20261010120000_warsaw_today_helper.sql), moved
-- here unchanged except that it takes several meals. Only security definer functions call it.
create or replace function private.repick_unsaved_upcoming(
  p_user_id uuid,
  p_provider text,
  p_provider_meal_ids text[]
)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_today date := private.warsaw_today();
  v_plan_ids uuid[];
  v_plan_id uuid;
begin
  select coalesce(array_agg(l.id order by l.week_start, l.id), '{}')
    into v_plan_ids
    from (
      select p.id, p.week_start
        from public.weekly_plans p
       where p.user_id = p_user_id
         and p.provider = p_provider
         and p.saved_at is null
         and p.week_start > v_today
         and exists (
           select 1
             from public.plan_meal_options o
            where o.plan_id = p.id
              and o.provider_meal_id = any (p_provider_meal_ids)
         )
       order by p.week_start, p.id
         for update
    ) as l;

  foreach v_plan_id in array v_plan_ids loop
    -- Re-checked under the lock: a plan saved or started meanwhile keeps its choices.
    continue when not exists (
      select 1
        from public.weekly_plans p
       where p.id = v_plan_id
         and p.saved_at is null
         and p.week_start > v_today
    );

    update public.plan_meal_options
       set is_chosen = false
     where plan_id = v_plan_id
       and is_chosen;

    perform public.pick_default_choices(v_plan_id);
  end loop;
end;
$$;

revoke execute on function private.repick_unsaved_upcoming(uuid, text, text[]) from public, anon, authenticated;

-- set_not_ordered: mark (p_not_ordered true) or unmark (false) the slot p_meal_type of p_meal_date in the
-- caller's plan p_plan_id, or every slot of that date when p_meal_type is null. Returns the number of slots
-- the call marked or unmarked. Raises not_found (P0002) for a missing plan, one of another user, or a date
-- (and meal type) the plan has no option for; mark_locked (55000) for a meal_date before today - 7 in
-- Europe/Warsaw. Marking deletes the ratings in those slots and re-picks the unsaved upcoming plans that
-- offer the meals whose rating was deleted. A null p_not_ordered raises 22004.
create or replace function public.set_not_ordered(
  p_plan_id uuid,
  p_meal_date date,
  p_meal_type text,
  p_not_ordered boolean
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_provider text;
  v_slots integer;
  v_meal_ids text[];
begin
  if p_not_ordered is null then
    raise exception using errcode = '22004', message = 'p_not_ordered must not be null';
  end if;

  -- Locking the plan row serializes marks with a re-delivery of the week and with rate_meal on its meals.
  select p.user_id, p.provider
    into v_user_id, v_provider
    from public.weekly_plans p
   where p.id = p_plan_id
     and p.user_id = auth.uid()
     for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'not_found';
  end if;

  select count(distinct o.meal_type)
    into v_slots
    from public.plan_meal_options o
   where o.plan_id = p_plan_id
     and o.meal_date = p_meal_date
     and (p_meal_type is null or o.meal_type = p_meal_type);

  if v_slots = 0 then
    raise exception using errcode = 'P0002', message = 'not_found';
  end if;

  if p_meal_date < private.warsaw_today() - 7 then
    raise exception using errcode = '55000', message = 'mark_locked';
  end if;

  if not p_not_ordered then
    delete from public.plan_not_ordered_slots m
     where m.plan_id = p_plan_id
       and m.meal_date = p_meal_date
       and (p_meal_type is null or m.meal_type = p_meal_type);

    return v_slots;
  end if;

  insert into public.plan_not_ordered_slots (plan_id, user_id, meal_date, meal_type)
  select distinct o.plan_id, v_user_id, o.meal_date, o.meal_type
    from public.plan_meal_options o
   where o.plan_id = p_plan_id
     and o.meal_date = p_meal_date
     and (p_meal_type is null or o.meal_type = p_meal_type)
  on conflict (plan_id, meal_date, meal_type) do nothing;

  -- Only the chosen option of a slot can be rated (rate_meal), so these are the chosen meals' ratings.
  with deleted as (
    delete from public.meal_ratings r
     using public.plan_meal_options o
     where r.option_id = o.id
       and o.plan_id = p_plan_id
       and o.meal_date = p_meal_date
       and (p_meal_type is null or o.meal_type = p_meal_type)
    returning o.provider_meal_id
  )
  select array_agg(distinct d.provider_meal_id)
    into v_meal_ids
    from deleted d;

  if v_meal_ids is not null then
    perform private.repick_unsaved_upcoming(v_user_id, v_provider, v_meal_ids);
  end if;

  return v_slots;
end;
$$;

revoke execute on function public.set_not_ordered(uuid, date, text, boolean) from public, anon;
grant execute on function public.set_not_ordered(uuid, date, text, boolean) to authenticated;

-- rate_meal: unchanged from 20261010120000_warsaw_today_helper.sql except that a marked slot raises
-- not_rateable, the plan row is locked for share (so a concurrent set_not_ordered either sees the new
-- rating and deletes it, or its mark is seen here), and the re-pick calls private.repick_unsaved_upcoming.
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
  v_provider_meal_id text;
  v_meal_date date;
  v_meal_type text;
  v_is_chosen boolean;
  v_today date := private.warsaw_today();
  v_rating smallint;
begin
  select p.user_id, p.id, p.provider, o.provider_meal_id, o.meal_date, o.meal_type, o.is_chosen
    into v_user_id, v_plan_id, v_provider, v_provider_meal_id, v_meal_date, v_meal_type, v_is_chosen
    from public.plan_meal_options o
    join public.weekly_plans p
      on p.id = o.plan_id
   where o.id = p_option_id
     and p.user_id = auth.uid()
     for share of p;

  if v_user_id is null then
    raise exception using errcode = 'P0002', message = 'not_found';
  end if;

  if not v_is_chosen or v_meal_date < v_today - 7 or v_meal_date > v_today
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

-- get_plan_recency: unchanged from 20261007120000_recency_saved_plans_only.sql except for the not exists:
-- a history meal whose slot is marked not ordered was not had, so it gives no note.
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
   group by o.id;
$$;

revoke execute on function public.get_plan_recency(uuid) from public, anon;
grant execute on function public.get_plan_recency(uuid) to authenticated;
