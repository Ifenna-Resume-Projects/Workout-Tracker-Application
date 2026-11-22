package dev.ifenna.workouttracker.common.exception;

/**
 * Thrown when a resource in the URL (e.g. /workouts/{id}) doesn't exist OR
 * isn't owned by the caller. Same error for both, so attackers can't probe
 * which IDs exist. Mapped to HTTP 404 by GlobalExceptionHandler.
 *
 * Extends RuntimeException (unchecked), so callers aren't forced to catch it and
 * Spring rolls back @Transactional methods automatically when it is thrown.
 */
public class ResourceNotFoundException extends RuntimeException {
    public ResourceNotFoundException(String resource, Object id) {
        super("%s with id %s was not found".formatted(resource, id));
    }
}