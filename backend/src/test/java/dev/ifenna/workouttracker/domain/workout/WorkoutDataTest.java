package dev.ifenna.workouttracker.domain.workout;

import static org.assertj.core.api.Assertions.assertThat;

import dev.ifenna.workouttracker.domain.common.ValidationError;
import dev.ifenna.workouttracker.domain.exercise.ExerciseType;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class WorkoutDataTest {

    private static final UUID SQUAT = UUID.randomUUID();
    private static final UUID PLANK = UUID.randomUUID();
    private static final Instant START = Instant.parse("2026-12-20T18:00:00Z");
    private static final Map<UUID, ExerciseType> TYPES = Map.of(SQUAT, ExerciseType.WEIGHT_REPS, PLANK, ExerciseType.DURATION);

    private static WorkoutSet set(String weight, Integer reps, Integer seconds) {
        return new WorkoutSet(UUID.randomUUID(),
                new SetValues(SetType.NORMAL, weight == null ? null : new BigDecimal(weight), reps, seconds, null), null);
    }

    private static WorkoutData workout(Instant end, String zone, List<WorkoutExercise> exercises) {
        return new WorkoutData("Legs", "", null, START, end, zone, exercises);
    }

    private static List<String> paths(List<ValidationError> errors) {
        return errors.stream().map(ValidationError::path).toList();
    }

    @Test
    void acceptsAValidWorkout() {
        var data = workout(START.plusSeconds(3600), "Europe/London", List.of(
                new WorkoutExercise(SQUAT, null, "", List.of(set("102.5", 5, null), set("0", 8, null))),
                new WorkoutExercise(PLANK, 1, "", List.of(set(null, null, 60)))));
        assertThat(data.validate(TYPES)).isEmpty();
    }

    @Test
    void checksSetValuesAgainstTheExerciseType() {
        var data = workout(START.plusSeconds(3600), "UTC", List.of(
                new WorkoutExercise(SQUAT, null, "", List.of(set("100", null, null))),
                new WorkoutExercise(PLANK, null, "", List.of(set("10", null, 60)))));
        assertThat(paths(data.validate(TYPES))).containsExactly(
                "/exercises/0/sets/0/reps", "/exercises/1/sets/0/weight_kg");
    }

    @Test
    void checksTimesZonesAndPrecision() {
        var data = workout(START.minusSeconds(1), "Mars/Olympus", List.of(
                new WorkoutExercise(SQUAT, 100, "", List.of(set("100.0001", 0, null)))));
        assertThat(paths(data.validate(TYPES))).containsExactly(
                "/time_zone", "/ended_at", "/exercises/0/superset_group", "/exercises/0/sets/0/weight_kg", "/exercises/0/sets/0/reps");
        assertThat(paths(workout(START.plusSeconds(24 * 3600 + 1), "UTC", List.of()).validate())).containsExactly("/ended_at");
    }

    @Test
    void setIdsMustBeUniqueAndRpeOnTheScale() {
        var id = UUID.randomUUID();
        var values = new SetValues(SetType.NORMAL, new BigDecimal("100"), 5, null, null);
        var data = workout(START.plusSeconds(60), "UTC", List.of(new WorkoutExercise(SQUAT, null, "", List.of(
                new WorkoutSet(id, values, new BigDecimal("8.5")),
                new WorkoutSet(id, values, new BigDecimal("8.3"))))));
        assertThat(paths(data.validate(TYPES))).containsExactly("/exercises/0/sets/1/id", "/exercises/0/sets/1/rpe");
    }
}
