package dev.ifenna.workouttracker.domain.common;

/**
 * One problem with user input.
 *
 * @param path where it is: a field name, or a JSON Pointer such as {@code /exercises/0/name}
 * @param message for people, such as "must be at most 100 characters"
 */
public record ValidationError(String path, String message) {}
