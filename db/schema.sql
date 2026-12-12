-- Applied at every startup, so each statement must be safe to run again.

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY,
  username      TEXT NOT NULL COLLATE NOCASE UNIQUE,
  password_hash TEXT NOT NULL
) STRICT;

-- Only a hash of the token is stored, so a leaked database can't be used to log in.
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL -- Unix time in seconds
) STRICT;

CREATE TABLE IF NOT EXISTS exercises (
  id      INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name    TEXT NOT NULL COLLATE NOCASE,
  UNIQUE (user_id, name)
) STRICT;

CREATE TABLE IF NOT EXISTS workouts (
  id           INTEGER PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  performed_on TEXT NOT NULL, -- YYYY-MM-DD, which also sorts by date
  notes        TEXT NOT NULL DEFAULT ''
) STRICT;

CREATE TABLE IF NOT EXISTS sets (
  id          INTEGER PRIMARY KEY,
  workout_id  INTEGER NOT NULL REFERENCES workouts (id) ON DELETE CASCADE,
  exercise_id INTEGER NOT NULL REFERENCES exercises (id),
  reps        INTEGER NOT NULL CHECK (reps > 0),
  weight_kg   REAL NOT NULL CHECK (weight_kg >= 0) -- 0 means bodyweight
) STRICT;

CREATE INDEX IF NOT EXISTS sessions_by_user ON sessions (user_id);
CREATE INDEX IF NOT EXISTS workouts_by_user_and_date ON workouts (user_id, performed_on);
CREATE INDEX IF NOT EXISTS sets_by_workout ON sets (workout_id);
CREATE INDEX IF NOT EXISTS sets_by_exercise ON sets (exercise_id);
