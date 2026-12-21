-- Synthetic data for docs/perf.md. Run on an empty, migrated database:
--   psql "$DATABASE_URL" -f infra/perf/seed.sql
-- Volumes: 1 heavy user (1,500 workouts, about 5 years) and 1,000 typical users (100 each).
-- Each workout has 6 exercises of 4 sets: about 101,500 workouts and 2.4 million sets.
\set ON_ERROR_STOP on
SELECT setseed(0.42);

INSERT INTO users (id, email, password_hash, display_name)
SELECT ('00000000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
       'user' || n || '@example.test', 'not-a-real-hash', 'User ' || n
FROM generate_series(0, 1000) AS n;  -- user 0 is the heavy user

INSERT INTO exercises (id, user_id, name, exercise_type, equipment, primary_muscle)
SELECT ('00000000-0000-4000-9000-' || lpad(to_hex(n), 12, '0'))::uuid, NULL,
       'Exercise ' || n, 'weight_reps', 'barbell', 'chest'
FROM generate_series(1, 60) AS n;

INSERT INTO workouts (id, user_id, name, performed_at, ended_at, time_zone, change_seq)
SELECT gen_random_uuid(), u.id, 'Workout ' || g, t, t + interval '70 minutes', 'Europe/London', g
FROM users AS u
CROSS JOIN LATERAL generate_series(1, CASE WHEN u.email = 'user0@example.test' THEN 1500 ELSE 100 END) AS g
CROSS JOIN LATERAL (
  SELECT timestamptz '2026-12-01 18:00Z' - g * interval '29 hours' - random() * interval '3 hours' AS t
) AS times;

UPDATE users AS u SET change_seq = (SELECT max(change_seq) FROM workouts WHERE user_id = u.id);

-- Each workout uses 6 different exercises out of 60.
INSERT INTO workout_exercises (workout_id, position, user_id, performed_at, exercise_id)
SELECT w.id, p, w.user_id, w.performed_at,
       ('00000000-0000-4000-9000-' ||
        lpad(to_hex((abs(hashtext(w.id::text)) + p * 7) % 60 + 1), 12, '0'))::uuid
FROM workouts AS w
CROSS JOIN generate_series(0, 5) AS p;

INSERT INTO workout_sets (id, workout_id, exercise_position, position, weight_kg, reps, rpe)
SELECT gen_random_uuid(), we.workout_id, we.position, s,
       round((40 + random() * 100)::numeric / 2.5) * 2.5,
       3 + floor(random() * 10)::int,
       CASE WHEN s = 3 THEN 8.5 END
FROM workout_exercises AS we
CROSS JOIN generate_series(0, 3) AS s;

VACUUM ANALYZE;
