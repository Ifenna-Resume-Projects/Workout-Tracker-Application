package dev.ifenna.workouttracker.common.exception;

/**
 * Request is well-formed JSON and passes field validation, but breaks a business
 * rule (e.g. endedAt before startedAt, unknown exercise id). HTTP 400.
 */
public class InvalidRequestException extends RuntimeException {
    public InvalidRequestException(String message) {
        super(message);
    }
}