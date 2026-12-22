-- Fixture for a verification run. Applied after migrations and `npm run db:seed`.
INSERT INTO users (id, name, email)
VALUES ('11111111-1111-4111-8111-111111111111', 'Vera Verify', 'vera@verify.invalid');

INSERT INTO workout_templates (id, user_id, name, day_number)
VALUES ('22222222-2222-4222-8222-222222222222', '11111111-1111-4111-8111-111111111111', 'Verify Push Day', 1);

INSERT INTO template_exercises
  (template_id, exercise_id, order_index, sets, mode, reps_min, reps_max, target_seconds, rest_time_seconds)
SELECT '22222222-2222-4222-8222-222222222222'::uuid, id, 0, 2, 'Reps'::workout_mode, 8, 12, NULL::integer, 60
FROM exercises WHERE name = 'Bench Press'
UNION ALL
SELECT '22222222-2222-4222-8222-222222222222'::uuid, id, 1, 1, 'Duration'::workout_mode, NULL, NULL, 30, 30
FROM exercises WHERE name = 'Planks';
