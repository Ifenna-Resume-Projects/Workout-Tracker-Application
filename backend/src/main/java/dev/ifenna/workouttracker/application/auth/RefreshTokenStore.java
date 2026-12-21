package dev.ifenna.workouttracker.application.auth;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

/** Stores only SHA-256 hashes of refresh tokens. */
public interface RefreshTokenStore {

    void insert(byte[] tokenHash, UUID userId, UUID familyId, Instant expiresAt);

    /** Finds a token and locks it until the transaction ends, so two refreshes can't both use it. */
    Optional<StoredToken> findAndLock(byte[] tokenHash);

    void markUsed(byte[] tokenHash, Instant at);

    /** Revokes every unrevoked token of the family. */
    void revokeFamily(UUID familyId, Instant at);

    record StoredToken(UUID userId, UUID familyId, Instant expiresAt, Instant usedAt, Instant revokedAt) {}
}
