-- V1: initial schema for the offline-first workout tracker.
-- Needs Postgres 15 or later (ON DELETE SET NULL with a column list).
--
-- Conventions (see docs/sync-protocol.md for why):
--   * Devices create rows offline, so anything a client can create has a client-generated
--     UUID primary key. The server never renumbers.
--   * Aggregate roots are exercises, routines and workouts. Each has:
--       version     optimistic concurrency; a sync mutation must name the version it edited
--       change_seq  per-user cursor for the future pull endpoint; taken from users.change_seq
--       deleted_at  tombstone, so other devices learn about deletions
--   * Child rows (routine_exercises, workout_exercises, workout_sets) are owned by their root
--     and are rewritten with it, so they have no version of their own.
--   * Weights are kilograms, distances metres, durations seconds, times timestamptz.
--   * No triggers. The application sets updated_at, version and change_seq, so the rules
--     live in one place (domain code) and stay testable without a database.
--   * Constraints are named, so the HTTP layer can map a violation to a precise error.

-- ---------------------------------------------------------------------------------------
-- Users
-- ---------------------------------------------------------------------------------------
CREATE TABLE users (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text        NOT NULL,
  password_hash text        NOT NULL,
  display_name  text        NOT NULL,
  weight_unit   text        NOT NULL DEFAULT 'kg',
  -- Last change_seq handed to one of this user's rows. Sync writes increment it while
  -- holding this row's lock, which also serializes each user's writes (see sync-protocol.md).
  change_seq    bigint      NOT NULL DEFAULT 0,
  version       integer     NOT NULL DEFAULT 1,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT users_email_format         CHECK (char_length(email) <= 254 AND email ~ '^[^@\s]+@[^@\s]+$'),
  CONSTRAINT users_display_name_length  CHECK (char_length(display_name) BETWEEN 1 AND 50),
  CONSTRAINT users_weight_unit          CHECK (weight_unit IN ('kg', 'lb')),
  CONSTRAINT users_change_seq_not_negative CHECK (change_seq >= 0),
  CONSTRAINT users_version_positive     CHECK (version >= 1)
);

CREATE UNIQUE INDEX users_email_key ON users (lower(email));

-- ---------------------------------------------------------------------------------------
-- Exercises: a shared built-in catalog (user_id IS NULL) plus each user's custom ones
-- ---------------------------------------------------------------------------------------
CREATE TABLE exercises (
  id             uuid        PRIMARY KEY,
  user_id        uuid        REFERENCES users (id) ON DELETE CASCADE,
  name           text        NOT NULL,
  exercise_type  text        NOT NULL,
  equipment      text        NOT NULL DEFAULT 'none',
  primary_muscle text        NOT NULL,
  version        integer     NOT NULL DEFAULT 1,
  change_seq     bigint      NOT NULL DEFAULT 0,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  deleted_at     timestamptz,

  CONSTRAINT exercises_name_length    CHECK (char_length(name) BETWEEN 1 AND 100 AND name = btrim(name)),
  -- Which fields a set records. The service checks sets against it; SQL can't see it from there.
  CONSTRAINT exercises_type           CHECK (exercise_type IN (
    'weight_reps', 'reps_only', 'weighted_bodyweight', 'assisted_bodyweight',
    'duration', 'weight_duration', 'distance_duration', 'weight_distance')),
  CONSTRAINT exercises_equipment      CHECK (equipment IN (
    'none', 'barbell', 'dumbbell', 'kettlebell', 'machine', 'cable', 'plate', 'band', 'other')),
  CONSTRAINT exercises_primary_muscle CHECK (primary_muscle IN (
    'chest', 'upper_back', 'lats', 'lower_back', 'shoulders', 'biceps', 'triceps', 'forearms',
    'abdominals', 'quadriceps', 'hamstrings', 'glutes', 'calves', 'full_body', 'cardio', 'other')),
  CONSTRAINT exercises_builtin_never_deleted CHECK (user_id IS NOT NULL OR deleted_at IS NULL),
  CONSTRAINT exercises_version_positive CHECK (version >= 1)
);

-- Names are unique per user, ignoring case. Deleted names may be reused.
CREATE UNIQUE INDEX exercises_custom_name_key  ON exercises (user_id, lower(name))
  WHERE user_id IS NOT NULL AND deleted_at IS NULL;
CREATE UNIQUE INDEX exercises_builtin_name_key ON exercises (lower(name))
  WHERE user_id IS NULL;
CREATE INDEX exercises_changes ON exercises (user_id, change_seq)
  WHERE user_id IS NOT NULL;

-- ---------------------------------------------------------------------------------------
-- Routines: reusable workout templates
-- ---------------------------------------------------------------------------------------
CREATE TABLE routines (
  id         uuid        PRIMARY KEY,
  user_id    uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name       text        NOT NULL,
  notes      text        NOT NULL DEFAULT '',
  version    integer     NOT NULL DEFAULT 1,
  change_seq bigint      NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,

  -- Target of workouts' composite foreign key, which keeps a workout's routine the user's own.
  CONSTRAINT routines_id_user_key       UNIQUE (id, user_id),
  CONSTRAINT routines_name_length       CHECK (char_length(name) BETWEEN 1 AND 100 AND name = btrim(name)),
  CONSTRAINT routines_notes_length      CHECK (char_length(notes) <= 5000),
  CONSTRAINT routines_version_positive  CHECK (version >= 1)
);

CREATE INDEX routines_changes ON routines (user_id, change_seq);

CREATE TABLE routine_exercises (
  routine_id     uuid     NOT NULL REFERENCES routines (id) ON DELETE CASCADE,
  position       smallint NOT NULL,
  exercise_id    uuid     NOT NULL REFERENCES exercises (id),
  superset_group smallint,
  rest_seconds   integer,
  notes          text     NOT NULL DEFAULT '',
  -- Targets such as [{"set_type": "normal", "weight_kg": 100, "reps": 5}]. Never queried
  -- relationally and always edited with the routine, so a JSON array is enough.
  planned_sets   jsonb    NOT NULL DEFAULT '[]',

  PRIMARY KEY (routine_id, position),
  CONSTRAINT routine_exercises_position     CHECK (position BETWEEN 0 AND 99),
  CONSTRAINT routine_exercises_superset     CHECK (superset_group BETWEEN 0 AND 99),
  CONSTRAINT routine_exercises_rest         CHECK (rest_seconds BETWEEN 0 AND 3600),
  CONSTRAINT routine_exercises_notes_length CHECK (char_length(notes) <= 1000),
  CONSTRAINT routine_exercises_planned_sets CHECK (
    jsonb_typeof(planned_sets) = 'array' AND jsonb_array_length(planned_sets) <= 50)
);

-- Lets the foreign-key check on exercises avoid a full scan when an account is deleted.
CREATE INDEX routine_exercises_exercise ON routine_exercises (exercise_id);

-- ---------------------------------------------------------------------------------------
-- Workouts, their exercises, and sets. Only finished workouts are synced; a workout in
-- progress stays on the device.
-- ---------------------------------------------------------------------------------------
CREATE TABLE workouts (
  id           uuid        PRIMARY KEY,
  user_id      uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  routine_id   uuid,
  name         text        NOT NULL,
  notes        text        NOT NULL DEFAULT '',
  performed_at timestamptz NOT NULL,  -- when the workout started
  ended_at     timestamptz NOT NULL,
  time_zone    text        NOT NULL,  -- IANA name where it was logged, for calendars and streaks
  version      integer     NOT NULL DEFAULT 1,
  change_seq   bigint      NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  deleted_at   timestamptz,

  -- The routine must belong to the same user. Deleting it clears only routine_id.
  CONSTRAINT workouts_routine_fk FOREIGN KEY (routine_id, user_id)
    REFERENCES routines (id, user_id) ON DELETE SET NULL (routine_id),
  -- Target of workout_exercises' foreign key, which copies user_id and performed_at.
  CONSTRAINT workouts_id_user_performed_key UNIQUE (id, user_id, performed_at),
  CONSTRAINT workouts_name_length      CHECK (char_length(name) BETWEEN 1 AND 200 AND name = btrim(name)),
  CONSTRAINT workouts_notes_length     CHECK (char_length(notes) <= 10000),
  CONSTRAINT workouts_time_zone_length CHECK (char_length(time_zone) BETWEEN 1 AND 64),
  CONSTRAINT workouts_ended_after_start CHECK (
    ended_at >= performed_at AND ended_at <= performed_at + interval '24 hours'),
  CONSTRAINT workouts_version_positive CHECK (version >= 1)
);

-- History feed: newest first, paged by (performed_at, id) keyset. Deleted rows are skipped.
CREATE INDEX workouts_history ON workouts (user_id, performed_at DESC, id DESC)
  WHERE deleted_at IS NULL;
CREATE INDEX workouts_changes ON workouts (user_id, change_seq);
CREATE INDEX workouts_routine ON workouts (routine_id) WHERE routine_id IS NOT NULL;

CREATE TABLE workout_exercises (
  workout_id     uuid        NOT NULL,
  position       smallint    NOT NULL,
  -- Copied from the workout, and kept equal to it by the foreign key below, so exercise
  -- history ("every bench press, newest first") needs no join to workouts.
  user_id        uuid        NOT NULL,
  performed_at   timestamptz NOT NULL,
  exercise_id    uuid        NOT NULL REFERENCES exercises (id),
  superset_group smallint,
  notes          text        NOT NULL DEFAULT '',

  PRIMARY KEY (workout_id, position),
  CONSTRAINT workout_exercises_workout_fk FOREIGN KEY (workout_id, user_id, performed_at)
    REFERENCES workouts (id, user_id, performed_at) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT workout_exercises_position     CHECK (position BETWEEN 0 AND 99),
  CONSTRAINT workout_exercises_superset     CHECK (superset_group BETWEEN 0 AND 99),
  CONSTRAINT workout_exercises_notes_length CHECK (char_length(notes) <= 1000)
);

-- Exercise history and personal-record recalculation. exercise_id leads so the same index
-- also serves the foreign-key check on exercises. Both queries match on exercise_id and
-- user_id, so column order costs them nothing.
CREATE INDEX workout_exercises_history
  ON workout_exercises (exercise_id, user_id, performed_at DESC);

CREATE TABLE workout_sets (
  id                uuid         PRIMARY KEY,  -- client-generated and stable across edits
  workout_id        uuid         NOT NULL,
  exercise_position smallint     NOT NULL,
  position          smallint     NOT NULL,
  set_type          text         NOT NULL DEFAULT 'normal',
  weight_kg         numeric(7,3),  -- 3 decimals keep pounds exact to 0.01 lb after a round trip
  reps              integer,
  duration_seconds  integer,
  distance_m        numeric(9,2),
  rpe               numeric(3,1),

  CONSTRAINT workout_sets_exercise_fk FOREIGN KEY (workout_id, exercise_position)
    REFERENCES workout_exercises (workout_id, position) ON DELETE CASCADE,
  CONSTRAINT workout_sets_position_key UNIQUE (workout_id, exercise_position, position),
  CONSTRAINT workout_sets_position  CHECK (position BETWEEN 0 AND 99),
  CONSTRAINT workout_sets_type      CHECK (set_type IN ('normal', 'warmup', 'dropset', 'failure')),
  CONSTRAINT workout_sets_weight    CHECK (weight_kg BETWEEN 0 AND 2000),
  CONSTRAINT workout_sets_reps      CHECK (reps BETWEEN 0 AND 9999),
  CONSTRAINT workout_sets_duration  CHECK (duration_seconds BETWEEN 1 AND 86400),
  CONSTRAINT workout_sets_distance  CHECK (distance_m BETWEEN 0 AND 1000000),
  CONSTRAINT workout_sets_rpe       CHECK (rpe IN (6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10)),
  CONSTRAINT workout_sets_has_value CHECK (num_nonnulls(weight_kg, reps, duration_seconds, distance_m) >= 1)
);

-- ---------------------------------------------------------------------------------------
-- Personal records: derived by the server whenever a workout changes. Clients never send them.
-- Holds the current best of each kind; history can be recomputed from sets.
-- ---------------------------------------------------------------------------------------
CREATE TABLE personal_records (
  user_id     uuid          NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  exercise_id uuid          NOT NULL REFERENCES exercises (id) ON DELETE CASCADE,
  record_type text          NOT NULL,
  value       numeric(12,3) NOT NULL,
  -- Cascades when the set is rewritten or deleted; the same transaction recomputes the record.
  set_id      uuid          NOT NULL REFERENCES workout_sets (id) ON DELETE CASCADE,
  achieved_at timestamptz   NOT NULL,
  updated_at  timestamptz   NOT NULL DEFAULT now(),

  PRIMARY KEY (user_id, exercise_id, record_type),
  CONSTRAINT personal_records_type CHECK (record_type IN (
    'heaviest_weight', 'best_estimated_1rm', 'most_reps', 'best_set_volume',
    'longest_duration', 'longest_distance')),
  CONSTRAINT personal_records_value_positive CHECK (value > 0)
);

CREATE INDEX personal_records_set      ON personal_records (set_id);
CREATE INDEX personal_records_exercise ON personal_records (exercise_id);

-- ---------------------------------------------------------------------------------------
-- Idempotency-Key header: one row per (user, key). Caches a whole HTTP response so a retried
-- request gets the same answer without redoing the work. Kept for 24 hours.
-- ---------------------------------------------------------------------------------------
CREATE TABLE idempotency_records (
  user_id         uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  idempotency_key text        NOT NULL,
  request_hash    bytea       NOT NULL,  -- SHA-256 of method, path and body
  state           text        NOT NULL DEFAULT 'in_progress',
  -- While in progress: after this time the request is presumed dead and the key may be
  -- taken over by a retry.
  locked_until    timestamptz,
  response_status smallint,
  response_body   jsonb,
  created_at      timestamptz NOT NULL DEFAULT now(),
  expires_at      timestamptz NOT NULL,

  PRIMARY KEY (user_id, idempotency_key),
  CONSTRAINT idempotency_records_key_format CHECK (idempotency_key ~ '^[!-~]{8,255}$'),
  CONSTRAINT idempotency_records_hash_size  CHECK (octet_length(request_hash) = 32),
  CONSTRAINT idempotency_records_state      CHECK (state IN ('in_progress', 'completed')),
  CONSTRAINT idempotency_records_lock CHECK ((state = 'in_progress') = (locked_until IS NOT NULL)),
  CONSTRAINT idempotency_records_response CHECK (
    (state = 'completed') = (response_status IS NOT NULL AND response_body IS NOT NULL))
);

CREATE INDEX idempotency_records_expiry ON idempotency_records (expires_at);

-- ---------------------------------------------------------------------------------------
-- Sync ledger: the outcome of every mutation the server has decided, written in the same
-- transaction as its effect. This makes each mutation take effect at most once, whatever
-- batch it is retried in. Kept for 90 days.
-- ---------------------------------------------------------------------------------------
CREATE TABLE sync_mutations (
  user_id      uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  mutation_id  uuid        NOT NULL,
  client_id    uuid        NOT NULL,  -- the device install that sent it, for support
  entity_type  text        NOT NULL,
  entity_id    uuid        NOT NULL,
  operation    text        NOT NULL,
  base_version integer,
  payload_hash bytea       NOT NULL,  -- detects a mutation_id reused for different content
  status       text        NOT NULL,
  result       jsonb       NOT NULL,  -- the result item sent to the client, replayed on retries
  received_at  timestamptz NOT NULL DEFAULT now(),

  PRIMARY KEY (user_id, mutation_id),
  CONSTRAINT sync_mutations_entity_type  CHECK (entity_type IN ('exercise', 'routine', 'workout')),
  CONSTRAINT sync_mutations_operation    CHECK (operation IN ('create', 'update', 'delete')),
  CONSTRAINT sync_mutations_base_version CHECK (
    (operation = 'create') = (base_version IS NULL) AND (base_version IS NULL OR base_version >= 1)),
  CONSTRAINT sync_mutations_hash_size    CHECK (octet_length(payload_hash) = 32),
  -- DUPLICATE is never stored: it is how a stored APPLIED is reported on a retry.
  CONSTRAINT sync_mutations_status       CHECK (status IN ('APPLIED', 'CONFLICT', 'REJECTED'))
);

-- Only used by the retention job. Rows arrive in time order, so a BRIN index is tiny.
CREATE INDEX sync_mutations_received ON sync_mutations USING brin (received_at);
