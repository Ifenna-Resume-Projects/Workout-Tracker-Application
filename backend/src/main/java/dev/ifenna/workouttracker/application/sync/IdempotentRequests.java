package dev.ifenna.workouttracker.application.sync;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import java.util.function.Supplier;

/**
 * The Idempotency-Key header: a retried request gets the stored response instead of being
 * processed again. Correctness doesn't depend on this (the mutation ledger provides it); it
 * saves work and gives clients the standard contract.
 */
public final class IdempotentRequests {

    /** After this, an unfinished request is presumed dead and a retry may take its key. */
    static final Duration LOCK = Duration.ofMinutes(2);
    static final Duration RETENTION = Duration.ofHours(24);

    private final Store store;
    private final Clock clock;

    public IdempotentRequests(Store store, Clock clock) {
        this.store = store;
        this.clock = clock;
    }

    public interface Store {

        /**
         * Records the key as in progress, unless a live record for it exists. A record that is
         * in progress past its lock, or completed past its expiry, is taken over. Runs and commits
         * on its own.
         */
        Claim claim(UUID userId, String key, byte[] requestHash, Instant now, Instant lockedUntil, Instant expiresAt);

        void complete(UUID userId, String key, Response response, Instant expiresAt);

        /** Forgets an in-progress key, so a retry runs at once. */
        void release(UUID userId, String key);
    }

    public sealed interface Claim {
        record Claimed() implements Claim {}

        record Completed(byte[] requestHash, Response response) implements Claim {}

        record InProgress(byte[] requestHash) implements Claim {}
    }

    public record Response(int status, String body) {}

    /** The outcome to send. {@code replayed} is true when it came from storage. */
    public record Outcome(Response response, boolean replayed) {}

    public static final class KeyReusedException extends RuntimeException {
        private static final long serialVersionUID = 1L;

        KeyReusedException() {
            super("Idempotency-Key was already used with a different request");
        }
    }

    public static final class InProgressException extends RuntimeException {
        private static final long serialVersionUID = 1L;

        InProgressException() {
            super("a request with this Idempotency-Key is still being processed");
        }
    }

    public Outcome execute(UUID userId, String key, byte[] requestHash, Supplier<Response> work) {
        Instant now = clock.instant();
        Claim claim = store.claim(userId, key, requestHash, now, now.plus(LOCK), now.plus(RETENTION));
        switch (claim) {
            case Claim.Completed c -> {
                if (!java.util.Arrays.equals(c.requestHash(), requestHash)) {
                    throw new KeyReusedException();
                }
                return new Outcome(c.response(), true);
            }
            case Claim.InProgress p -> {
                if (!java.util.Arrays.equals(p.requestHash(), requestHash)) {
                    throw new KeyReusedException();
                }
                throw new InProgressException();
            }
            case Claim.Claimed c -> {
                // fall through to do the work
            }
        }

        Response response;
        try {
            response = work.get();
        } catch (RuntimeException e) {
            store.release(userId, key);
            throw e;
        }
        if (response.status() == 200) {
            store.complete(userId, key, response, clock.instant().plus(RETENTION));
        } else {
            store.release(userId, key);
        }
        return new Outcome(response, false);
    }
}
