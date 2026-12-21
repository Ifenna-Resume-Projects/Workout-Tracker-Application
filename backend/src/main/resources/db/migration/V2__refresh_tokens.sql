-- Refresh tokens for the API's bearer authentication. See AuthService for the rules.

CREATE TABLE refresh_tokens (
  token_hash bytea       PRIMARY KEY,  -- SHA-256 of the token; the token itself is never stored
  user_id    uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  -- Every token descended from one login. Reusing an already-rotated token revokes the family,
  -- since it means the token was copied.
  family_id  uuid        NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at    timestamptz,  -- when it was exchanged for a new one
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT refresh_tokens_hash_size CHECK (octet_length(token_hash) = 32),
  CONSTRAINT refresh_tokens_expiry    CHECK (expires_at > created_at)
);

CREATE INDEX refresh_tokens_family ON refresh_tokens (family_id);
CREATE INDEX refresh_tokens_user   ON refresh_tokens (user_id);
CREATE INDEX refresh_tokens_expiry ON refresh_tokens (expires_at);  -- for the cleanup job
