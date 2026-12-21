package dev.ifenna.workouttracker.domain.routine;

import dev.ifenna.workouttracker.domain.workout.SetValues;
import java.util.List;
import java.util.UUID;

public record RoutineExercise(
        UUID exerciseId, Integer supersetGroup, Integer restSeconds, String notes, List<SetValues> plannedSets) {

    public RoutineExercise {
        plannedSets = List.copyOf(plannedSets);
    }
}
