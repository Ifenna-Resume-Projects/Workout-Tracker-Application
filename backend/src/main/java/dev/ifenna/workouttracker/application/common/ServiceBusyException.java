package dev.ifenna.workouttracker.application.common;

import java.time.Duration;

/** The server is at capacity for this kind of work. Answered with 503 and Retry-After. */
public final class ServiceBusyException extends RuntimeException {

    private static final long serialVersionUID = 1L;

    private final transient Duration retryAfter;

    public ServiceBusyException(String message, Duration retryAfter) {
        super(message);
        this.retryAfter = retryAfter;
    }

    public Duration retryAfter() {
        return retryAfter;
    }
}
