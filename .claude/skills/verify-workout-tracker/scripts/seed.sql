-- Fixture for a verification run. Applied after migrations and `npm run db:seed`.
INSERT INTO users (id, name, email)
VALUES
  ('11111111-1111-4111-8111-111111111111', 'Vera Verify', 'vera@verify.invalid'),
  ('33333333-3333-4333-8333-333333333333', 'Carla Verify', 'carla@verify.invalid'),
  ('44444444-4444-4444-8444-444444444444', 'Ines Verify', 'ines@verify.invalid'),
  ('55555555-5555-4555-8555-555555555555', 'Sam Verify', 'sam@verify.invalid');

INSERT INTO coach_profiles (user_id, display_name)
VALUES ('33333333-3333-4333-8333-333333333333', 'Carla Fictícia');

INSERT INTO workout_templates (id, user_id, name, day_number)
VALUES ('22222222-2222-4222-8222-222222222222', '11111111-1111-4111-8111-111111111111', 'Verify Push Day', 1);

INSERT INTO template_exercises
  (template_id, exercise_id, order_index, sets, mode, reps_min, reps_max, target_seconds, rest_time_seconds)
SELECT '22222222-2222-4222-8222-222222222222'::uuid, id, 0, 2, 'Reps'::workout_mode, 8, 12, NULL::integer, 60
FROM exercises WHERE name = 'Bench Press'
UNION ALL
SELECT '22222222-2222-4222-8222-222222222222'::uuid, id, 1, 1, 'Duration'::workout_mode, NULL, NULL, 30, 30
FROM exercises WHERE name = 'Planks';
