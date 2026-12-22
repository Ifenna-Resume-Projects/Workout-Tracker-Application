-- Routines can sit in a named folder; the starter split lives in "Default routines".
-- NULL means no folder (the client shows those under "My routines").
ALTER TABLE routines
  ADD COLUMN folder text,
  ADD CONSTRAINT routines_folder_length CHECK (folder IS NULL OR (char_length(folder) BETWEEN 1 AND 50 AND folder = btrim(folder)));

-- Which version of the starter routines the account has been given (StarterRoutines.VERSION).
-- 0: none yet. Accounts made before this migration had version 1 (three routines) and are
-- upgraded once by StarterRoutineSetup.upgrade.
ALTER TABLE users ADD COLUMN starter_routines_version integer NOT NULL DEFAULT 0;
UPDATE users SET starter_routines_version = 1;
