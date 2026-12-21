package dev.ifenna.workouttracker.domain.common;

import java.util.List;

/** Input that breaks a rule. Lists every problem found, not just the first. */
public final class InvalidInputException extends RuntimeException {

    private static final long serialVersionUID = 1L;

    private final transient List<ValidationError> errors;

    public InvalidInputException(List<ValidationError> errors) {
        super(errors.isEmpty() ? "invalid input" : errors.getFirst().path() + " " + errors.getFirst().message());
        this.errors = List.copyOf(errors);
    }

    public List<ValidationError> errors() {
        return errors;
    }
}
