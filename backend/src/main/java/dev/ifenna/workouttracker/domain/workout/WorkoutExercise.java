package dev.ifenna.workouttracker.domain.workout;

import java.util.List;
import java.util.UUID;

public record WorkoutExercise(UUID exerciseId, Integer supersetGroup, String notes, List<WorkoutSet> sets) {

    public WorkoutExercise {
        sets = List.copyOf(sets);
    }
}
