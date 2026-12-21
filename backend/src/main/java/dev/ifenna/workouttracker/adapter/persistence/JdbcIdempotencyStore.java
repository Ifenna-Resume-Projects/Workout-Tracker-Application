package dev.ifenna.workouttracker.adapter.persistence;

import dev.ifenna.workouttracker.application.sync.IdempotentRequests;
import dev.ifenna.workouttracker.application.sync.IdempotentRequests.Claim;
import dev.ifenna.workouttracker.application.sync.IdempotentRequests.Response;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/**
 * Each statement runs on its own, outside the mutations' transactions. Concurrent requests with
 * the same key are settled by the primary key and the conditional takeover update.
 */
@Component
class JdbcIdempotencyStore implements IdempotentRequests.Store {

    private final JdbcClient jdbc;

    JdbcIdempotencyStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public Claim claim(UUID userId, String key, byte[] requestHash, Instant now, Instant lockedUntil, Instant expiresAt) {
        boolean inserted = jdbc.sql("""
                INSERT INTO idempotency_records (user_id, idempotency_key, request_hash, locked_until, expires_at)
                VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING""")
                .params(userId, key, requestHash, Jdbc.timestamp(lockedUntil), Jdbc.timestamp(expiresAt))
                .update() == 1;
        if (inserted) {
            return new Claim.Claimed();
        }
        // Take over a request that died, or a record that has expired. Only one caller can win.
        boolean tookOver = jdbc.sql("""
                UPDATE idempotency_records
                SET request_hash = ?, state = 'in_progress', locked_until = ?, expires_at = ?,
                    response_status = NULL, response_body = NULL, created_at = ?
                WHERE user_id = ? AND idempotency_key = ?
                  AND ((state = 'in_progress' AND locked_until < ?) OR (state = 'completed' AND expires_at < ?))""")
                .params(requestHash, Jdbc.timestamp(lockedUntil), Jdbc.timestamp(expiresAt), Jdbc.timestamp(now),
                        userId, key, Jdbc.timestamp(now), Jdbc.timestamp(now))
                .update() == 1;
        if (tookOver) {
            return new Claim.Claimed();
        }
        Optional<Claim> existing = jdbc.sql("""
                SELECT request_hash, state, response_status, response_body::text AS body
                FROM idempotency_records WHERE user_id = ? AND idempotency_key = ?""")
                .params(userId, key)
                .query((rs, row) -> "completed".equals(rs.getString("state"))
                        ? (Claim) new Claim.Completed(rs.getBytes("request_hash"), new Response(rs.getInt("response_status"), rs.getString("body")))
                        : new Claim.InProgress(rs.getBytes("request_hash")))
                .optional();
        // Deleted between our statements (its request failed): try again from the start.
        return existing.orElseGet(() -> claim(userId, key, requestHash, now, lockedUntil, expiresAt));
    }

    @Override
    public void complete(UUID userId, String key, Response response, Instant expiresAt) {
        jdbc.sql("""
                UPDATE idempotency_records
                SET state = 'completed', locked_until = NULL, response_status = ?, response_body = ?::jsonb, expires_at = ?
                WHERE user_id = ? AND idempotency_key = ?""")
                .params(response.status(), response.body(), Jdbc.timestamp(expiresAt), userId, key)
                .update();
    }

    @Override
    public void release(UUID userId, String key) {
        jdbc.sql("DELETE FROM idempotency_records WHERE user_id = ? AND idempotency_key = ? AND state = 'in_progress'")
                .params(userId, key).update();
    }
}
