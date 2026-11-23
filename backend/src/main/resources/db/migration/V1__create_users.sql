-- Flyway runs files in version order (V1, V2, ...) exactly once and records them
-- in the flyway_schema_history table. NEVER edit a migration after it has run
-- anywhere; create a new V<n> file instead. Flyway checksums each file and refuses
-- to start if an applied one changed.

CREATE TABLE users (
    id            UUID         PRIMARY KEY DEFAULT gen_random_uuid(), -- built into Postgres 13+
    email         VARCHAR(255) NOT NULL,
    password_hash VARCHAR(100) NOT NULL,          -- BCrypt hashes are 60 chars; never store raw passwords
    display_name  VARCHAR(50)  NOT NULL,
    role          VARCHAR(20)  NOT NULL DEFAULT 'USER',
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT now(),  -- TIMESTAMPTZ = timezone-aware
    updated_at    TIMESTAMPTZ  NOT NULL DEFAULT now(),

    CONSTRAINT uk_users_email UNIQUE (email),     -- DB-level guarantee, even under race conditions
    CONSTRAINT ck_users_role  CHECK (role IN ('USER', 'ADMIN'))
);