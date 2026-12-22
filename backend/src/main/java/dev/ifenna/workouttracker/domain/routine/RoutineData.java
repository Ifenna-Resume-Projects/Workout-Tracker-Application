package dev.ifenna.workouttracker.domain.routine;

import dev.ifenna.workouttracker.domain.common.Errors;
import dev.ifenna.workouttracker.domain.common.Text;
import dev.ifenna.workouttracker.domain.common.ValidationError;
import dev.ifenna.workouttracker.domain.sync.EntityData;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;

/**
 * A workout template, as synced. Planned sets are targets, so they aren't checked against the
 * exercise type. {@code folder} groups routines on screen; null means none.
 */
public record RoutineData(String name, String notes, String folder, List<RoutineExercise> exercises) implements EntityData {

    public RoutineData {
        exercises = List.copyOf(exercises);
    }

    @Override
    public Set<UUID> exerciseIds() {
        Set<UUID> ids = new LinkedHashSet<>();
        exercises.forEach(exercise -> ids.add(exercise.exerciseId()));
        return ids;
    }

    @Override
    public List<ValidationError> validate() {
        Errors errors = new Errors();
        errors.text("/name", name, 1, 100);
        if (folder != null) {
            errors.text("/folder", folder, 1, 50);
        }
        if (notes == null || Text.length(notes) > 5000) {
            errors.add("/notes", "must be at most 5000 characters");
        }
        if (exercises.size() > 100) {
            errors.add("/exercises", "must have at most 100 exercises");
        }
        for (int e = 0; e < exercises.size(); e++) {
            RoutineExercise exercise = exercises.get(e);
            String path = "/exercises/" + e;
            errors.range(path + "/superset_group", exercise.supersetGroup(), 0, 99);
            errors.range(path + "/rest_seconds", exercise.restSeconds(), 0, 3600);
            if (exercise.notes() == null || Text.length(exercise.notes()) > 1000) {
                errors.add(path + "/notes", "must be at most 1000 characters");
            }
            if (exercise.plannedSets().size() > 50) {
                errors.add(path + "/planned_sets", "must have at most 50 sets");
            }
            // Ranges only. Planned sets may leave any value open.
            for (int s = 0; s < exercise.plannedSets().size(); s++) {
                var set = exercise.plannedSets().get(s);
                String setPath = path + "/planned_sets/" + s;
                errors.range(setPath + "/weight_kg", set.weightKg(), 0, 2000, 3);
                errors.range(setPath + "/reps", set.reps(), 1, 9999);
                errors.range(setPath + "/duration_seconds", set.durationSeconds(), 1, 86400);
                errors.range(setPath + "/distance_m", set.distanceM(), 0, 1_000_000, 2);
            }
        }
        return errors.list();
    }
}
