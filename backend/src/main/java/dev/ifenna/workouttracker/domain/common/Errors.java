package dev.ifenna.workouttracker.domain.common;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;

/** Collects validation errors under JSON Pointer paths. */
public final class Errors {

    private final List<ValidationError> errors = new ArrayList<>();

    public void add(String path, String message) {
        errors.add(new ValidationError(path, message));
    }

    public List<ValidationError> list() {
        return List.copyOf(errors);
    }

    public boolean isEmpty() {
        return errors.isEmpty();
    }

    public void text(String path, String value, int min, int max) {
        if (value == null) {
            add(path, "is required");
        } else if (!value.equals(value.strip())) {
            add(path, "must not start or end with spaces");
        } else if (Text.length(value) < min) {
            add(path, min == 1 ? "is required" : "must be at least " + min + " characters");
        } else if (Text.length(value) > max) {
            add(path, "must be at most " + max + " characters");
        }
    }

    public void range(String path, Integer value, int min, int max) {
        if (value != null && (value < min || value > max)) {
            add(path, "must be between " + min + " and " + max);
        }
    }

    public void range(String path, BigDecimal value, long min, long max, int decimals) {
        if (value == null) {
            return;
        }
        if (value.compareTo(BigDecimal.valueOf(min)) < 0 || value.compareTo(BigDecimal.valueOf(max)) > 0) {
            add(path, "must be between " + min + " and " + max);
        } else if (value.stripTrailingZeros().scale() > decimals) {
            add(path, "must have at most " + decimals + " decimal places");
        }
    }
}
