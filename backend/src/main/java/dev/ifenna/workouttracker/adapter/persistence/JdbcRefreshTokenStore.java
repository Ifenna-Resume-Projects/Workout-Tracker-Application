package dev.ifenna.workouttracker.adapter.persistence;

import dev.ifenna.workouttracker.application.auth.RefreshTokenStore;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

@Component
class JdbcRefreshTokenStore implements RefreshTokenStore {

    private final JdbcClient jdbc;

    JdbcRefreshTokenStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public void insert(byte[] tokenHash, UUID userId, UUID familyId, Instant expiresAt) {
        jdbc.sql("INSERT INTO refresh_tokens (token_hash, user_id, family_id, expires_at) VALUES (?, ?, ?, ?)")
                .params(tokenHash, userId, familyId, Timestamp.from(expiresAt))
                .update();
    }

    @Override
    public Optional<StoredToken> findAndLock(byte[] tokenHash) {
        return jdbc.sql("""
                SELECT user_id, family_id, expires_at, used_at, revoked_at
                FROM refresh_tokens WHERE token_hash = ? FOR UPDATE""")
                .param(tokenHash)
                .query((rs, row) -> new StoredToken(
                        rs.getObject("user_id", UUID.class),
                        rs.getObject("family_id", UUID.class),
                        Jdbc.instant(rs, "expires_at"),
                        Jdbc.instant(rs, "used_at"),
                        Jdbc.instant(rs, "revoked_at")))
                .optional();
    }

    @Override
    public void markUsed(byte[] tokenHash, Instant at) {
        jdbc.sql("UPDATE refresh_tokens SET used_at = ? WHERE token_hash = ?")
                .params(Timestamp.from(at), tokenHash)
                .update();
    }

    @Override
    public void revokeFamily(UUID familyId, Instant at) {
        jdbc.sql("UPDATE refresh_tokens SET revoked_at = ? WHERE family_id = ? AND revoked_at IS NULL")
                .params(Timestamp.from(at), familyId)
                .update();
    }
}
