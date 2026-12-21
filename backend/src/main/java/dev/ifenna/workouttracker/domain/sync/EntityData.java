package dev.ifenna.workouttracker.domain.sync;

import dev.ifenna.workouttracker.domain.common.ValidationError;
import java.util.List;
import java.util.Set;
import java.util.UUID;

/**
 * The full state of a syncable aggregate: ExerciseData, RoutineData or WorkoutData. Not sealed,
 * because sealing across packages needs Java modules.
 */
public interface EntityData {

    /** Problems that need nothing but the data itself to find. */
    List<ValidationError> validate();

    /** Exercises this aggregate refers to. */
    default Set<UUID> exerciseIds() {
        return Set.of();
    }
}
