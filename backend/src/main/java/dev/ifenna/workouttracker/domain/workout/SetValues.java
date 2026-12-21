package dev.ifenna.workouttracker.domain.workout;

import dev.ifenna.workouttracker.domain.common.Errors;
import dev.ifenna.workouttracker.domain.exercise.ExerciseType;
import dev.ifenna.workouttracker.domain.exercise.ExerciseType.SetField;
import java.math.BigDecimal;

/** The measured values of a set. Which ones apply depends on the exercise type. */
public record SetValues(SetType setType, BigDecimal weightKg, Integer reps, Integer durationSeconds, BigDecimal distanceM) {

    Object get(SetField field) {
        return switch (field) {
            case WEIGHT -> weightKg;
            case REPS -> reps;
            case DURATION -> durationSeconds;
            case DISTANCE -> distanceM;
        };
    }

    /** Checks ranges, and when the exercise type is known, which values are present. */
    void validate(Errors errors, String path, ExerciseType type) {
        errors.range(path + "/weight_kg", weightKg, 0, 2000, 3);
        errors.range(path + "/reps", reps, 1, 9999);
        errors.range(path + "/duration_seconds", durationSeconds, 1, 86400);
        errors.range(path + "/distance_m", distanceM, 0, 1_000_000, 2);
        if (type == null) {
            return;
        }
        for (SetField field : SetField.values()) {
            boolean needed = type.fields().contains(field);
            Object value = get(field);
            if (needed && value == null) {
                errors.add(path + "/" + field.jsonName(), "is required for a " + type.wireName() + " exercise");
            } else if (!needed && value != null) {
                errors.add(path + "/" + field.jsonName(), "must be null for a " + type.wireName() + " exercise");
            }
        }
    }
}
