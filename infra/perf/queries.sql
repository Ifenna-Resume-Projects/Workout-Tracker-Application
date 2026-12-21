-- The hot queries, for docs/perf.md. Run after seed.sql:
--   psql "$DATABASE_URL" -f infra/perf/queries.sql
\set ON_ERROR_STOP on
\set user_id '''00000000-0000-4000-8000-000000000000'''
\set exercise_id '''00000000-0000-4000-9000-000000000001'''
\pset pager off

-- Values the keyset and workout-detail queries need: a cursor 300 workouts deep.
SELECT performed_at AS cursor_at, id AS cursor_id
FROM workouts WHERE user_id = :user_id AND deleted_at IS NULL
ORDER BY performed_at DESC, id DESC OFFSET 299 LIMIT 1 \gset

\echo '=== Q1 history, first page'
EXPLAIN (ANALYZE, BUFFERS, SETTINGS)
SELECT id, name, performed_at, ended_at
FROM workouts
WHERE user_id = :user_id AND deleted_at IS NULL
ORDER BY performed_at DESC, id DESC
LIMIT 20;

\echo '=== Q2 history, page 16 by keyset'
EXPLAIN (ANALYZE, BUFFERS, SETTINGS)
SELECT id, name, performed_at, ended_at
FROM workouts
WHERE user_id = :user_id AND deleted_at IS NULL
  AND (performed_at, id) < (:'cursor_at', :'cursor_id')
ORDER BY performed_at DESC, id DESC
LIMIT 20;

\echo '=== Q3 workout detail'
EXPLAIN (ANALYZE, BUFFERS, SETTINGS)
SELECT we.position, we.exercise_id, s.position AS set_position, s.weight_kg, s.reps, s.rpe
FROM workout_exercises AS we
JOIN workout_sets AS s ON s.workout_id = we.workout_id AND s.exercise_position = we.position
WHERE we.workout_id = :'cursor_id'
ORDER BY we.position, s.position;

\echo '=== Q4 exercise history, newest 50 sets'
EXPLAIN (ANALYZE, BUFFERS, SETTINGS)
SELECT we.performed_at, s.position, s.weight_kg, s.reps
FROM workout_exercises AS we
JOIN workout_sets AS s ON s.workout_id = we.workout_id AND s.exercise_position = we.position
WHERE we.exercise_id = :exercise_id AND we.user_id = :user_id
ORDER BY we.performed_at DESC, s.position
LIMIT 50;

\echo '=== Q5 personal record recalculation: heaviest set'
EXPLAIN (ANALYZE, BUFFERS, SETTINGS)
SELECT s.id, s.weight_kg, we.performed_at
FROM workout_exercises AS we
JOIN workout_sets AS s ON s.workout_id = we.workout_id AND s.exercise_position = we.position
WHERE we.exercise_id = :exercise_id AND we.user_id = :user_id AND s.weight_kg IS NOT NULL
ORDER BY s.weight_kg DESC, we.performed_at
LIMIT 1;

\echo '=== Q6 pull changes after a cursor'
EXPLAIN (ANALYZE, BUFFERS, SETTINGS)
SELECT id, version, change_seq, deleted_at
FROM workouts
WHERE user_id = :user_id AND change_seq > 1400
ORDER BY change_seq
LIMIT 200;

\echo '=== Q7 pull: which aggregates changed (the query JdbcChanges runs, limit 200 + 1)'
EXPLAIN (ANALYZE, BUFFERS, SETTINGS)
SELECT entity, id, change_seq FROM (
  (SELECT 'exercise' AS entity, id, change_seq FROM exercises
   WHERE user_id = :user_id AND change_seq > 1400 ORDER BY change_seq LIMIT 201)
  UNION ALL
  (SELECT 'routine', id, change_seq FROM routines
   WHERE user_id = :user_id AND change_seq > 1400 ORDER BY change_seq LIMIT 201)
  UNION ALL
  (SELECT 'workout', id, change_seq FROM workouts
   WHERE user_id = :user_id AND change_seq > 1400 ORDER BY change_seq LIMIT 201)
) changed
ORDER BY change_seq
LIMIT 201;

SELECT array_agg(id) AS page_ids FROM (
  SELECT id FROM workouts WHERE user_id = :user_id AND change_seq > 1400 ORDER BY change_seq LIMIT 200
) page \gset

\echo '=== Q8 pull: sets of 200 workouts in one query (JdbcWorkouts.findMany)'
EXPLAIN (ANALYZE, BUFFERS, SETTINGS)
SELECT workout_id, exercise_position, id, set_type, weight_kg, reps, duration_seconds, distance_m, rpe
FROM workout_sets WHERE workout_id = ANY(:'page_ids'::uuid[]) ORDER BY workout_id, exercise_position, position;

\echo '=== Sizes'
SELECT relname AS table_name,
       pg_size_pretty(pg_table_size(c.oid))   AS table_size,
       pg_size_pretty(pg_indexes_size(c.oid)) AS index_size
FROM pg_class AS c
JOIN pg_namespace AS n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind = 'r' AND relname <> 'flyway_schema_history'
ORDER BY pg_total_relation_size(c.oid) DESC;
SELECT pg_size_pretty(pg_database_size(current_database())) AS database_size;
