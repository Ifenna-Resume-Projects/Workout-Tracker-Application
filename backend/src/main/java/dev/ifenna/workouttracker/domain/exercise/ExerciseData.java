package dev.ifenna.workouttracker.domain.exercise;

import dev.ifenna.workouttracker.domain.common.Errors;
import dev.ifenna.workouttracker.domain.common.ValidationError;
import dev.ifenna.workouttracker.domain.sync.EntityData;
import java.util.List;

/** A custom exercise, as synced. */
public record ExerciseData(String name, ExerciseType exerciseType, Equipment equipment, Muscle primaryMuscle)
        implements EntityData {

    @Override
    public List<ValidationError> validate() {
        Errors errors = new Errors();
        errors.text("/name", name, 1, 100);
        return errors.list();
    }
}
