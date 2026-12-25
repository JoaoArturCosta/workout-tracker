-- Carla coaches Ines since the Monday five weeks ago. All invented.
-- Applied on top of seed.sql by `verify.sh seed coaching`.
BEGIN;
CREATE TEMP TABLE this_week ON COMMIT DROP AS
SELECT date_trunc('week', now() AT TIME ZONE 'UTC') AS monday;

INSERT INTO coaching_relationships
  (id, coach_id, client_id, status, client_label, start_date, checkin_weekday, time_zone,
   consent_version, consented_at, created_at, accepted_at)
SELECT '66666666-6666-4666-8666-666666666666', '33333333-3333-4333-8333-333333333333',
  '44444444-4444-4444-8444-444444444444', 'Active', 'Ines from the gym', monday::date - 35, 1,
  'Europe/Lisbon', '2027-01', monday - interval '36 days', monday - interval '37 days',
  monday - interval '36 days'
FROM this_week;

INSERT INTO coaching_consents
  (relationship_id, consent_version, locale, coach_name, start_date, checkin_weekday, time_zone, consented_at)
SELECT id, consent_version, 'pt-PT', 'Carla Fictícia', start_date, checkin_weekday, time_zone, consented_at
FROM coaching_relationships;

INSERT INTO workout_templates (id, user_id, name, day_number, coach_relationship_id)
VALUES
  ('77777777-7777-4777-8777-777777777777', '44444444-4444-4444-8444-444444444444',
   'Carla Leg Day', 1, '66666666-6666-4666-8666-666666666666'),
  ('88888888-8888-4888-8888-888888888888', '44444444-4444-4444-8444-444444444444',
   'Ines Arm Day', 3, NULL);

INSERT INTO template_exercises
  (template_id, exercise_id, order_index, sets, mode, reps_min, reps_max, target_seconds, rpe_target, rest_time_seconds)
SELECT plan.template_id::uuid, exercises.id, plan.position, plan.sets, plan.mode::workout_mode,
  plan.reps_min, plan.reps_max, plan.seconds, plan.rpe, plan.rest
FROM (VALUES
  ('77777777-7777-4777-8777-777777777777', 'Squats', 0, 3, 'Reps', 6, 8, NULL::integer, 8, 120),
  ('77777777-7777-4777-8777-777777777777', 'Bulgarian Split Squats', 1, 2, 'Reps', 10, 12, NULL, NULL, 90),
  ('77777777-7777-4777-8777-777777777777', 'Planks', 2, 2, 'Duration', NULL, NULL, 45, NULL, 60),
  ('88888888-8888-4888-8888-888888888888', 'Hammer Curls', 0, 3, 'Reps', 10, 12, NULL, NULL, 60)
) AS plan (template_id, exercise, position, sets, mode, reps_min, reps_max, seconds, rpe, rest)
JOIN exercises ON exercises.name = plan.exercise;

-- One row for each exercise of a workout. `day` counts from the start date. The
-- workout on day -4 is from before it, so the coach must never see it.
CREATE TEMP TABLE done ON COMMIT DROP AS
SELECT * FROM (VALUES
  (-4, 'Ines Arm Day', 'Completed', 'Hammer Curls', ARRAY[9, 9, 9], ARRAY[12, 11, 10]),
  (2, 'Carla Leg Day', 'Completed', 'Squats', ARRAY[40, 40, 40], ARRAY[8, 8, 7]),
  (2, 'Carla Leg Day', 'Completed', 'Bulgarian Split Squats', ARRAY[8, 8], ARRAY[12, 10]),
  (2, 'Carla Leg Day', 'Completed', 'Planks', ARRAY[0, 0], ARRAY[40, 35]),
  (9, 'Carla Leg Day', 'Completed', 'Squats', ARRAY[42.5, 42.5, 42.5], ARRAY[8, 7, 7]),
  (9, 'Carla Leg Day', 'Completed', 'Bulgarian Split Squats', ARRAY[8, 8], ARRAY[12, 12]),
  (9, 'Carla Leg Day', 'Completed', 'Planks', ARRAY[0, 0], ARRAY[45, 40]),
  (14, 'Carla Leg Day', 'Completed', 'Squats', ARRAY[42.5, 42.5, 42.5], ARRAY[8, 8, 8]),
  (14, 'Carla Leg Day', 'Completed', 'Bulgarian Split Squats', ARRAY[10, 10], ARRAY[10, 10]),
  (14, 'Carla Leg Day', 'Completed', 'Planks', ARRAY[0, 0], ARRAY[45, 45]),
  (18, 'Carla Leg Day', 'Completed', 'Squats', ARRAY[45, 45, 45], ARRAY[7, 6, 6]),
  (18, 'Carla Leg Day', 'Completed', 'Planks', ARRAY[0, 0], ARRAY[50, 45]),
  (23, 'Carla Leg Day', 'Completed', 'Squats', ARRAY[45, 45, 45], ARRAY[8, 7, 7]),
  (23, 'Carla Leg Day', 'Completed', 'Bulgarian Split Squats', ARRAY[10, 10], ARRAY[12, 11]),
  (23, 'Carla Leg Day', 'Completed', 'Planks', ARRAY[0, 0], ARRAY[50, 50]),
  (31, 'Carla Leg Day', 'Partial', 'Squats', ARRAY[47.5, 47.5], ARRAY[8, 6])
) AS row (day, template, status, exercise, loads, results);

INSERT INTO workout_sessions
  (user_id, template_id, status, template_name, template_day_number, start_time, end_time, duration_minutes, completed)
SELECT DISTINCT workout_templates.user_id, workout_templates.id, done.status::workout_status,
  workout_templates.name, workout_templates.day_number,
  monday - interval '35 days' + done.day * interval '1 day' + interval '18 hours',
  monday - interval '35 days' + done.day * interval '1 day' + interval '19 hours', 60,
  done.status = 'Completed'
FROM done
JOIN workout_templates ON workout_templates.name = done.template
CROSS JOIN this_week;

INSERT INTO session_exercises
  (session_id, template_exercise_id, exercise_id, exercise_name, order_index, set_count, mode,
   reps_min, reps_max, target_seconds, rpe_target, rest_time_seconds)
SELECT session.id, plan.id, plan.exercise_id, done.exercise, plan.order_index, plan.sets, plan.mode,
  plan.reps_min, plan.reps_max, plan.target_seconds, plan.rpe_target, plan.rest_time_seconds
FROM done
CROSS JOIN this_week
JOIN workout_sessions AS session
  ON session.start_time = monday - interval '35 days' + done.day * interval '1 day' + interval '18 hours'
JOIN exercises ON exercises.name = done.exercise
JOIN template_exercises AS plan
  ON plan.template_id = session.template_id AND plan.exercise_id = exercises.id;

INSERT INTO session_sets
  (session_exercise_id, set_number, status, mode, weight, reps, external_load_kg, actual_reps,
   actual_seconds, completed_at, completed)
SELECT occurrence.id, result.number, 'Completed', occurrence.mode, result.load,
  CASE occurrence.mode WHEN 'Reps' THEN result.value ELSE 0 END, result.load,
  CASE occurrence.mode WHEN 'Reps' THEN result.value END,
  CASE occurrence.mode WHEN 'Duration' THEN result.value END,
  session.start_time + interval '30 minutes', true
FROM done
CROSS JOIN this_week
JOIN workout_sessions AS session
  ON session.start_time = monday - interval '35 days' + done.day * interval '1 day' + interval '18 hours'
JOIN session_exercises AS occurrence
  ON occurrence.session_id = session.id AND occurrence.exercise_name = done.exercise
CROSS JOIN LATERAL unnest(done.loads, done.results) WITH ORDINALITY AS result (load, value, number);

-- The set that ended the Partial workout early.
INSERT INTO session_sets (session_exercise_id, set_number, status, mode, weight, reps, external_load_kg)
SELECT occurrence.id, 3, 'Skipped', 'Reps', 47.5, 0, 47.5
FROM session_exercises AS occurrence
JOIN workout_sessions AS session ON session.id = occurrence.session_id
WHERE session.status = 'Partial';
COMMIT;
