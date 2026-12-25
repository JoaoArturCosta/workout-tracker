-- Eight ended weeks of Ines and the current one, and Sam, who started on the same day and
-- entered nothing. All invented.
-- Applied by `verify.sh seed review`, on top of `verify.sh seed coaching`.
BEGIN;
CREATE TEMP TABLE start ON COMMIT DROP AS
SELECT date_trunc('week', now() AT TIME ZONE 'UTC')::date AS monday,
  '66666666-6666-4666-8666-666666666666'::uuid AS relationship_id,
  '44444444-4444-4444-8444-444444444444'::uuid AS client_id;

UPDATE coaching_relationships SET start_date = monday - 56 FROM start WHERE id = relationship_id;
UPDATE coaching_consents SET start_date = monday - 56
FROM start WHERE coaching_consents.relationship_id = start.relationship_id;

INSERT INTO coaching_relationships
  (id, coach_id, client_id, status, client_label, start_date, checkin_weekday, time_zone,
   consent_version, consented_at, created_at, accepted_at)
SELECT '99999999-9999-4999-8999-999999999999', coach_id, '55555555-5555-4555-8555-555555555555',
  status, 'Sam from the gym', start_date, checkin_weekday, time_zone, consent_version, consented_at,
  created_at, accepted_at
FROM coaching_relationships;
INSERT INTO coaching_consents
  (relationship_id, consent_version, locale, coach_name, start_date, checkin_weekday, time_zone, consented_at)
SELECT '99999999-9999-4999-8999-999999999999', consent_version, locale, coach_name, start_date,
  checkin_weekday, time_zone, consented_at
FROM coaching_consents;

INSERT INTO daily_targets
  (relationship_id, effective_from, steps, calories_kcal, protein_g, carbs_g, fat_g, sleep_hours,
   cardio_minutes_week, workouts_week, water_l, updated_at)
SELECT relationship_id, monday + target.day, target.steps, target.kcal, 140, target.carbs, 65, 7.5,
  target.cardio, 2, 2.5, monday + target.day - interval '1 day'
FROM start CROSS JOIN (VALUES
  (-56, 8000, 2250, 270, 90),
  (-21, 9000, 2150, 245, 120)
) AS target (day, steps, kcal, carbs, cardio);

-- Every day up to yesterday, but one Sunday in two is not logged.
INSERT INTO daily_checkins
  (user_id, local_date, weight_kg, calories_kcal, protein_g, carbs_g, fat_g, sleep_hours, steps,
   cardio_minutes, updated_at)
SELECT client_id, monday - 56 + day,
  round(74.6 - day * 0.032 + (day * 5 % 7) * 0.09, 2),
  2080 + (day * 37 % 11) * 22, 124 + (day * 13 % 9) * 3, 228 + (day * 17 % 8) * 5, 60 + day * 3 % 9,
  6.5 + (day * 3 % 5) * 0.5, 7400 + (day * 29 % 13) * 260,
  CASE WHEN day % 7 IN (1, 3, 5) THEN 35 + day % 4 * 5 END,
  monday - 56 + day + interval '21 hours'
FROM start CROSS JOIN generate_series(0, 62) AS day
WHERE monday - 56 + day < (now() AT TIME ZONE 'UTC')::date AND day % 14 <> 6;

INSERT INTO weekly_checkins
  (relationship_id, week_start, adherence, hunger, sleep_quality, energy, stress, drive, summary, updated_at)
SELECT relationship_id, monday - 56 + answer.week * 7, answer.adherence, answer.hunger, answer.sleep,
  answer.energy, answer.stress, answer.drive, answer.summary, monday - 49 + answer.week * 7 + interval '8 hours'
FROM start CROSS JOIN (VALUES
  (0, 7, 5, 6, 6, 5, 8, 'Primeira semana, ainda a acertar as refeições.'),
  (1, 8, 4, 7, 7, 4, 8, NULL),
  (2, 7, 6, 5, 6, 6, 7, 'Dois jantares fora de casa.'),
  (3, 8, 4, 7, 7, 4, 8, NULL),
  (5, 9, 4, 7, 8, 3, 9, 'Os agachamentos já saem melhor.'),
  (6, 8, 5, 6, 7, 5, 8, 'Fome ao fim da tarde, sobretudo na quinta.'),
  (7, 9, 3, 7, 8, 4, 9, 'Semana boa. No sábado troquei a caminhada pela bicicleta.')
) AS answer (week, adherence, hunger, sleep, energy, stress, drive, summary);

-- The week that ended last waits for its review. The version is of no known format, so
-- the app does not say whether a week changed after its review.
INSERT INTO weekly_reviews
  (relationship_id, week_start, feedback, reviewed_version, reviewed_at, updated_at)
SELECT relationship_id, monday - 56 + week * 7,
  CASE week
    WHEN 6 THEN 'Boa semana. Guarda uma peça de fruta para o fim da tarde e mantém as caminhadas. No agachamento, sobe para 45 kg se as três séries chegarem às 8 repetições.'
    WHEN 4 THEN NULL
    ELSE 'Bom trabalho. Continua assim.'
  END,
  'seed', monday - 49 + week * 7 + interval '10 hours', monday - 49 + week * 7 + interval '10 hours'
FROM start CROSS JOIN generate_series(0, 6) AS week;
COMMIT;
