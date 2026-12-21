package dev.ifenna.workouttracker.application.auth;

/** Wrong email or password, or an unusable refresh token. Deliberately says no more. */
public final class InvalidCredentialsException extends RuntimeException {

    private static final long serialVersionUID = 1L;

    public InvalidCredentialsException() {
        super("invalid credentials");
    }
}
