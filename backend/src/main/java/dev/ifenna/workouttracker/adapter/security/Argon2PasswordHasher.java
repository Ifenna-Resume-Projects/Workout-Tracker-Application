package dev.ifenna.workouttracker.adapter.security;

import dev.ifenna.workouttracker.application.auth.PasswordHasher;
import dev.ifenna.workouttracker.application.common.ServiceBusyException;
import java.time.Duration;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import org.springframework.security.crypto.argon2.Argon2PasswordEncoder;
import org.springframework.stereotype.Component;

/**
 * Argon2id. BCrypt would ignore everything past 72 bytes, and passwords may be 128 characters.
 *
 * <p>Each hash uses 16 MiB, so at most four run at once: a burst of logins can't exhaust the
 * 512 MB free-tier instance. A request waits up to five seconds for a slot and is then told
 * to retry (503), rather than queueing without end: with virtual threads, waiting requests
 * cost almost nothing to hold, so the queue itself would never push back.
 */
@Component
class Argon2PasswordHasher implements PasswordHasher {

    private final Argon2PasswordEncoder encoder = Argon2PasswordEncoder.defaultsForSpringSecurity_v5_8();
    private final Semaphore slots = new Semaphore(4, true);
    private final String dummyHash = encoder.encode("password for timing only");

    @Override
    public String hash(String password) {
        return limited(() -> encoder.encode(password));
    }

    @Override
    public boolean matches(String password, String hash) {
        boolean known = hash != null;
        boolean result = limited(() -> encoder.matches(password, known ? hash : dummyHash));
        return known && result;
    }

    private <T> T limited(java.util.function.Supplier<T> work) {
        try {
            if (!slots.tryAcquire(5, TimeUnit.SECONDS)) {
                throw new ServiceBusyException("Too many sign-ins at once. Try again shortly.", Duration.ofSeconds(2));
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new ServiceBusyException("Interrupted while waiting to check a password.", Duration.ofSeconds(2));
        }
        try {
            return work.get();
        } finally {
            slots.release();
        }
    }
}
