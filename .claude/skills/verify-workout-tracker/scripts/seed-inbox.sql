-- Carla coaches three people whose Check-in day is today: a week of Ines and of Sam ended
-- yesterday, and Vera's first one begins. Only Ines sent her weekly check-in. All invented.
-- Applied on top of seed.sql by `verify.sh seed inbox`.
BEGIN;
CREATE TEMP TABLE clients ON COMMIT DROP AS
SELECT relationship_id::uuid, client_id::uuid, label, today - 7 * weeks AS start_date, today
FROM (VALUES
  ('a1111111-1111-4111-8111-111111111111', '44444444-4444-4444-8444-444444444444', 'Ines', 1),
  ('a2222222-2222-4222-8222-222222222222', '55555555-5555-4555-8555-555555555555', 'Sam', 1),
  ('a3333333-3333-4333-8333-333333333333', '11111111-1111-4111-8111-111111111111', 'Vera', 0)
) AS client (relationship_id, client_id, label, weeks)
CROSS JOIN (SELECT (now() AT TIME ZONE 'UTC')::date AS today) AS date;

INSERT INTO coaching_relationships
  (id, coach_id, client_id, status, client_label, start_date, checkin_weekday, time_zone,
   consent_version, consented_at, created_at, accepted_at)
SELECT relationship_id, '33333333-3333-4333-8333-333333333333', client_id, 'Active', label,
  start_date, extract(isodow FROM today), 'Europe/Lisbon', '2027-01', start_date,
  start_date - interval '1 day', start_date
FROM clients;

INSERT INTO coaching_consents
  (relationship_id, consent_version, locale, coach_name, start_date, checkin_weekday, time_zone, consented_at)
SELECT id, consent_version, 'pt-PT', 'Carla Fictícia', start_date, checkin_weekday, time_zone, consented_at
FROM coaching_relationships;

INSERT INTO daily_targets (relationship_id, effective_from, steps, calories_kcal, protein_g, updated_at)
SELECT relationship_id, start_date, 9000, 2100, 130, start_date FROM clients;

-- Sam left two days out.
INSERT INTO daily_checkins (user_id, local_date, weight_kg, calories_kcal, protein_g, steps, updated_at)
SELECT client_id, start_date + day, 70 + day * 0.1, 2000 + day * 30, 120 + day, 8000 + day * 250,
  start_date + day + interval '21 hours'
FROM clients CROSS JOIN generate_series(0, 6) AS day
WHERE start_date < today AND NOT (label = 'Sam' AND day IN (2, 5));

INSERT INTO weekly_checkins
  (relationship_id, week_start, adherence, hunger, sleep_quality, energy, stress, drive, summary, updated_at)
SELECT relationship_id, start_date, 8, 4, 7, 7, 3, 8, 'Semana calma, dormi melhor.', today
FROM clients WHERE label = 'Ines';
COMMIT;
