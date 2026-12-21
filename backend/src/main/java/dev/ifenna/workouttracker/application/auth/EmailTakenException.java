package dev.ifenna.workouttracker.application.auth;

public final class EmailTakenException extends RuntimeException {

    private static final long serialVersionUID = 1L;

    public EmailTakenException() {
        super("an account with this email already exists");
    }
}
