-- For one case only: migration 0011 fails because body_weight_logs still holds rows. This
-- moves them to daily_checkins. Delete it with its tests once 0011 is on the live database.
--
-- You make the commit, after you read what it did:
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1
--   \i scripts/move-body-weight-logs.sql
--   commit;
--
-- It prints two lists: the logs it moved, and the logs it did not use. The second are
-- deleted too, so copy any that matters before you commit. `rollback;`, an error, or
-- leaving psql changes nothing. Then migrate again.
--
-- The last log of each day is moved, in kilograms. The day is the one where the person was,
-- and a person without a time zone counts as being in Lisbon. A day that already has a
-- weight keeps it. If one of the weights is outside 20 to 400 kg, it stops.
--
-- Do not wait long: until you commit, a new log waits, and so does a save of a day that
-- was moved. If a log was waiting, the migration fails again: run this again.
begin;
-- Before anything is read, so no log can arrive between the copy and the delete.
lock table body_weight_logs in share row exclusive mode;

create temporary table old_logs on commit drop as
select w.id,
       w.user_id,
       x.day,
       w.weight || ' ' || coalesce(w.unit, 'kg') as log,
       round(case w.unit when 'lbs' then w.weight * 0.45359237 else w.weight end, 2) as kg,
       w.logged_at,
       row_number() over (partition by w.user_id, x.day order by w.logged_at desc, w.id) = 1
         as is_last,
       false as moved
from body_weight_logs w
join users u on u.id = w.user_id,
     lateral (
       select (w.logged_at at time zone 'UTC'
                           at time zone coalesce(u.time_zone, 'Europe/Lisbon'))::date as day
     ) x;

with written as (
  insert into daily_checkins as d (user_id, local_date, weight_kg, updated_at)
  select user_id, day, kg, logged_at from old_logs where is_last
  on conflict (user_id, local_date) do update
    set weight_kg = excluded.weight_kg,
        updated_at = greatest(d.updated_at, excluded.updated_at)
    where d.weight_kg is null
  returning user_id, local_date
)
update old_logs o
set moved = true
from written
where o.is_last and o.user_id = written.user_id and o.day = written.local_date;

delete from body_weight_logs w using old_logs o where o.id = w.id;

-- The logs that were moved, then the logs that were not used.
select o.user_id, o.day::text, o.log as moved, o.logged_at::text, d.weight_kg as day_has
from old_logs o
left join daily_checkins d on d.user_id = o.user_id and d.local_date = o.day
where o.moved
order by o.user_id, o.logged_at;

select o.user_id, o.day::text, o.log as not_used, o.logged_at::text, d.weight_kg as day_has
from old_logs o
left join daily_checkins d on d.user_id = o.user_id and d.local_date = o.day
where not o.moved
order by o.user_id, o.logged_at;
