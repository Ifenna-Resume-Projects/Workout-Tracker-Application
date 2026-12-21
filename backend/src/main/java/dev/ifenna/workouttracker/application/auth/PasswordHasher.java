package dev.ifenna.workouttracker.application.auth;

/** Slow, salted password hashing. */
public interface PasswordHasher {

    String hash(String password);

    /**
     * Whether the password matches the hash. When {@code hash} is null (no such user), takes
     * as long as a real check and returns false, so response time doesn't reveal which emails
     * have accounts.
     */
    boolean matches(String password, String hash);
}
