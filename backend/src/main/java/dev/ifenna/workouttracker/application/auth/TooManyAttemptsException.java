package dev.ifenna.workouttracker.application.auth;

import java.time.Duration;

/** A rate limit was reached. Answered with 429 and Retry-After. */
public final class TooManyAttemptsException extends RuntimeException {

    private static final long serialVersionUID = 1L;

    private final transient Duration retryAfter;

    public TooManyAttemptsException(String message, Duration retryAfter) {
        super(message);
        this.retryAfter = retryAfter;
    }

    public Duration retryAfter() {
        return retryAfter;
    }

    /** "Try again in 3 minutes", rounded up. */
    public static String tryAgainIn(Duration wait) {
        long seconds = wait.toSeconds();
        if (seconds < 60) {
            return "Try again in " + seconds + (seconds == 1 ? " second." : " seconds.");
        }
        long minutes = (seconds + 59) / 60;
        return "Try again in " + minutes + (minutes == 1 ? " minute." : " minutes.");
    }
}
