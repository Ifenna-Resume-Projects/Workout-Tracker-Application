package dev.ifenna.workouttracker.adapter.security;

import dev.ifenna.workouttracker.application.auth.PasswordHasher;
import java.util.concurrent.Semaphore;
import org.springframework.security.crypto.argon2.Argon2PasswordEncoder;
import org.springframework.stereotype.Component;

/**
 * Argon2id. BCrypt would ignore everything past 72 bytes, and passwords may be 128 characters.
 *
 * <p>Each hash uses 16 MiB, so at most four run at once: a burst of logins can't exhaust the
 * 512 MB free-tier instance.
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
        slots.acquireUninterruptibly();
        try {
            return work.get();
        } finally {
            slots.release();
        }
    }
}
