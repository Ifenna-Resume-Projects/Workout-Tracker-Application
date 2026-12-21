package dev.ifenna.workouttracker.domain.workout;

import dev.ifenna.workouttracker.domain.common.Errors;
import dev.ifenna.workouttracker.domain.common.Text;
import dev.ifenna.workouttracker.domain.common.ValidationError;
import dev.ifenna.workouttracker.domain.exercise.ExerciseType;
import dev.ifenna.workouttracker.domain.sync.EntityData;
import java.math.BigDecimal;
import java.time.DateTimeException;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/** A finished workout, as synced: the whole aggregate, exercises and sets in display order. */
public record WorkoutData(
        String name,
        String notes,
        UUID routineId,
        Instant performedAt,
        Instant endedAt,
        String timeZone,
        List<WorkoutExercise> exercises) implements EntityData {

    public static final Duration MAX_LENGTH = Duration.ofHours(24);
    private static final Set<BigDecimal> RPE_VALUES = Set.of(
            new BigDecimal("6"), new BigDecimal("6.5"), new BigDecimal("7"), new BigDecimal("7.5"), new BigDecimal("8"),
            new BigDecimal("8.5"), new BigDecimal("9"), new BigDecimal("9.5"), new BigDecimal("10"));

    public WorkoutData {
        exercises = List.copyOf(exercises);
    }

    @Override
    public Set<UUID> exerciseIds() {
        Set<UUID> ids = new LinkedHashSet<>();
        exercises.forEach(exercise -> ids.add(exercise.exerciseId()));
        return ids;
    }

    public Set<UUID> setIds() {
        Set<UUID> ids = new HashSet<>();
        exercises.forEach(exercise -> exercise.sets().forEach(set -> ids.add(set.id())));
        return ids;
    }

    @Override
    public List<ValidationError> validate() {
        return validate(Map.of());
    }

    /** @param exerciseTypes types of the referenced exercises, to check each set's values */
    public List<ValidationError> validate(Map<UUID, ExerciseType> exerciseTypes) {
        Errors errors = new Errors();
        errors.text("/name", name, 1, 200);
        if (notes == null || Text.length(notes) > 10_000) {
            errors.add("/notes", "must be at most 10000 characters");
        }
        if (timeZone == null || timeZone.length() > 64 || !isZone(timeZone)) {
            errors.add("/time_zone", "must be an IANA time zone such as Europe/London");
        }
        if (performedAt != null && endedAt != null) {
            if (endedAt.isBefore(performedAt)) {
                errors.add("/ended_at", "must not be before performed_at");
            } else if (Duration.between(performedAt, endedAt).compareTo(MAX_LENGTH) > 0) {
                errors.add("/ended_at", "must be within 24 hours of performed_at");
            }
        }
        if (exercises.size() > 100) {
            errors.add("/exercises", "must have at most 100 exercises");
        }

        Set<UUID> seenSets = new HashSet<>();
        for (int e = 0; e < exercises.size(); e++) {
            WorkoutExercise exercise = exercises.get(e);
            String path = "/exercises/" + e;
            errors.range(path + "/superset_group", exercise.supersetGroup(), 0, 99);
            if (exercise.notes() == null || Text.length(exercise.notes()) > 1000) {
                errors.add(path + "/notes", "must be at most 1000 characters");
            }
            if (exercise.sets().size() > 100) {
                errors.add(path + "/sets", "must have at most 100 sets");
            }
            ExerciseType type = exerciseTypes.get(exercise.exerciseId());
            for (int s = 0; s < exercise.sets().size(); s++) {
                WorkoutSet set = exercise.sets().get(s);
                String setPath = path + "/sets/" + s;
                if (!seenSets.add(set.id())) {
                    errors.add(setPath + "/id", "is used by another set in this workout");
                }
                set.values().validate(errors, setPath, type);
                if (set.rpe() != null && RPE_VALUES.stream().noneMatch(v -> v.compareTo(set.rpe()) == 0)) {
                    errors.add(setPath + "/rpe", "must be 6 to 10 in steps of 0.5");
                }
            }
        }
        return errors.list();
    }

    private static boolean isZone(String id) {
        try {
            ZoneId.of(id);
            return true;
        } catch (DateTimeException e) {
            return false;
        }
    }
}
