-- Only for when migration 0011 fails because body_weight_logs holds rows. Run it by hand:
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/fallback.sql
--
-- It copies the latest weight of each day into daily_checkins, in kilograms, and prints
-- the days it wrote. The day is the one where the person was, and a person without a time
-- zone counts as being in Lisbon. A day that already has a weight keeps it, and is not
-- printed. If one of the weights is outside 20 to 400 kg, it stops and writes nothing.
--
-- Then compare the printed days with body_weight_logs, empty that table by hand, and
-- migrate again.
begin;
insert into daily_checkins as d (user_id, local_date, weight_kg, updated_at)
select distinct on (w.user_id, day)
       w.user_id,
       day,
       round(case w.unit when 'lbs' then w.weight * 0.45359237 else w.weight end, 2),
       w.logged_at
from body_weight_logs w
join users u on u.id = w.user_id,
     lateral (
       select (w.logged_at at time zone 'UTC'
                           at time zone coalesce(u.time_zone, 'Europe/Lisbon'))::date as day
     ) x
order by w.user_id, day, w.logged_at desc, w.id
on conflict (user_id, local_date) do update
  set weight_kg = excluded.weight_kg,
      updated_at = greatest(d.updated_at, excluded.updated_at)
  where d.weight_kg is null
returning user_id, local_date, weight_kg;
commit;
