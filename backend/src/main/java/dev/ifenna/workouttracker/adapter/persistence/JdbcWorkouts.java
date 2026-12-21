package dev.ifenna.workouttracker.adapter.persistence;

import dev.ifenna.workouttracker.application.sync.Stored;
import dev.ifenna.workouttracker.application.sync.SyncPorts;
import dev.ifenna.workouttracker.domain.common.WireName;
import dev.ifenna.workouttracker.domain.workout.SetType;
import dev.ifenna.workouttracker.domain.workout.SetValues;
import dev.ifenna.workouttracker.domain.workout.WorkoutData;
import dev.ifenna.workouttracker.domain.workout.WorkoutExercise;
import dev.ifenna.workouttracker.domain.workout.WorkoutSet;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

@Component
class JdbcWorkouts implements SyncPorts.Workouts {

    private final JdbcClient jdbc;
    private final JdbcTemplate template;

    JdbcWorkouts(JdbcClient jdbc, JdbcTemplate template) {
        this.jdbc = jdbc;
        this.template = template;
    }

    private record Root(UUID id, UUID userId, String name, String notes, UUID routineId, Instant performedAt,
            Instant endedAt, String timeZone, int version, Instant updatedAt, Instant deletedAt) {}

    private record ExerciseRow(int position, UUID exerciseId, Integer supersetGroup, String notes) {}

    @Override
    public Optional<Stored<WorkoutData>> find(UUID id) {
        return findMany(List.of(id)).stream().findFirst();
    }

    @Override
    public List<Stored<WorkoutData>> findMany(Collection<UUID> ids) {
        if (ids.isEmpty()) {
            return List.of();
        }
        UUID[] array = Jdbc.array(ids);
        List<Root> roots = jdbc.sql("""
                SELECT id, user_id, name, notes, routine_id, performed_at, ended_at, time_zone, version, updated_at, deleted_at
                FROM workouts WHERE id = ANY(?)""")
                .param(array)
                .query((rs, row) -> new Root(Jdbc.uuid(rs, "id"), Jdbc.uuid(rs, "user_id"), rs.getString("name"),
                        rs.getString("notes"), Jdbc.uuid(rs, "routine_id"), Jdbc.instant(rs, "performed_at"),
                        Jdbc.instant(rs, "ended_at"), rs.getString("time_zone"), rs.getInt("version"),
                        Jdbc.instant(rs, "updated_at"), Jdbc.instant(rs, "deleted_at")))
                .list();
        Map<UUID, List<WorkoutExercise>> children = children(array);
        return roots.stream()
                .map(r -> new Stored<>(r.id(), r.userId(), r.version(), r.updatedAt(), r.deletedAt(),
                        new WorkoutData(r.name(), r.notes(), r.routineId(), r.performedAt(), r.endedAt(), r.timeZone(),
                                children.getOrDefault(r.id(), List.of()))))
                .toList();
    }

    private record Position(UUID workoutId, int position) {}

    /** Exercises and their sets for the given workouts, in order: two queries for any number. */
    private Map<UUID, List<WorkoutExercise>> children(UUID[] workoutIds) {
        Map<Position, ExerciseRow> exercises = new LinkedHashMap<>();
        jdbc.sql("""
                SELECT workout_id, position, exercise_id, superset_group, notes
                FROM workout_exercises WHERE workout_id = ANY(?) ORDER BY workout_id, position""")
                .param(workoutIds)
                .query((java.sql.ResultSet rs) -> {
                    exercises.put(new Position(Jdbc.uuid(rs, "workout_id"), rs.getInt("position")), new ExerciseRow(
                            rs.getInt("position"), Jdbc.uuid(rs, "exercise_id"), Jdbc.integer(rs, "superset_group"), rs.getString("notes")));
                });
        Map<Position, List<WorkoutSet>> sets = new HashMap<>();
        jdbc.sql("""
                SELECT workout_id, exercise_position, id, set_type, weight_kg, reps, duration_seconds, distance_m, rpe
                FROM workout_sets WHERE workout_id = ANY(?) ORDER BY workout_id, exercise_position, position""")
                .param(workoutIds)
                .query((java.sql.ResultSet rs) -> {
                    sets.computeIfAbsent(new Position(Jdbc.uuid(rs, "workout_id"), rs.getInt("exercise_position")), k -> new ArrayList<>())
                            .add(new WorkoutSet(
                                    Jdbc.uuid(rs, "id"),
                                    new SetValues(WireName.parse(SetType.class, rs.getString("set_type")).orElseThrow(),
                                            Jdbc.decimal(rs, "weight_kg"), Jdbc.integer(rs, "reps"),
                                            Jdbc.integer(rs, "duration_seconds"), Jdbc.decimal(rs, "distance_m")),
                                    Jdbc.decimal(rs, "rpe")));
                });
        Map<UUID, List<WorkoutExercise>> byWorkout = new HashMap<>();
        exercises.forEach((key, e) -> byWorkout.computeIfAbsent(key.workoutId(), k -> new ArrayList<>()).add(
                new WorkoutExercise(e.exerciseId(), e.supersetGroup(), e.notes(), sets.getOrDefault(key, List.of()))));
        return byWorkout;
    }

    @Override
    public void insert(UUID userId, UUID id, WorkoutData data, long changeSeq) {
        jdbc.sql("""
                INSERT INTO workouts (id, user_id, routine_id, name, notes, performed_at, ended_at, time_zone, change_seq)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""")
                .params(id, userId, data.routineId(), data.name(), data.notes(), Jdbc.timestamp(data.performedAt()),
                        Jdbc.timestamp(data.endedAt()), data.timeZone(), changeSeq)
                .update();
        insertChildren(userId, id, data);
    }

    @Override
    public void replace(UUID id, WorkoutData data, int newVersion, long changeSeq) {
        // Children first: deleting them also removes personal records that pointed at their sets,
        // which the caller recomputes afterwards.
        jdbc.sql("DELETE FROM workout_exercises WHERE workout_id = ?").param(id).update();
        UUID userId = jdbc.sql("""
                UPDATE workouts SET routine_id = ?, name = ?, notes = ?, performed_at = ?, ended_at = ?, time_zone = ?,
                       version = ?, change_seq = ?, updated_at = now(), deleted_at = NULL
                WHERE id = ? RETURNING user_id""")
                .params(data.routineId(), data.name(), data.notes(), Jdbc.timestamp(data.performedAt()),
                        Jdbc.timestamp(data.endedAt()), data.timeZone(), newVersion, changeSeq, id)
                .query(UUID.class).single();
        insertChildren(userId, id, data);
    }

    @Override
    public void delete(UUID id, int newVersion, long changeSeq) {
        jdbc.sql("DELETE FROM workout_exercises WHERE workout_id = ?").param(id).update();
        jdbc.sql("UPDATE workouts SET deleted_at = now(), updated_at = now(), version = ?, change_seq = ? WHERE id = ?")
                .params(newVersion, changeSeq, id).update();
    }

    @Override
    public Set<UUID> setIdsUsedElsewhere(Collection<UUID> setIds, UUID workoutId) {
        if (setIds.isEmpty()) {
            return Set.of();
        }
        return new HashSet<>(jdbc.sql("SELECT id FROM workout_sets WHERE id = ANY(?) AND workout_id <> ?")
                .params(Jdbc.array(setIds), workoutId).query(UUID.class).list());
    }

    private void insertChildren(UUID userId, UUID workoutId, WorkoutData data) {
        List<Object[]> exercises = new ArrayList<>();
        List<Object[]> sets = new ArrayList<>();
        for (int e = 0; e < data.exercises().size(); e++) {
            WorkoutExercise exercise = data.exercises().get(e);
            exercises.add(new Object[] {workoutId, e, userId, Jdbc.timestamp(data.performedAt()), exercise.exerciseId(),
                exercise.supersetGroup(), exercise.notes()});
            for (int s = 0; s < exercise.sets().size(); s++) {
                WorkoutSet set = exercise.sets().get(s);
                SetValues v = set.values();
                sets.add(new Object[] {set.id(), workoutId, e, s, v.setType().wireName(), v.weightKg(), v.reps(),
                    v.durationSeconds(), v.distanceM(), set.rpe()});
            }
        }
        template.batchUpdate("""
                INSERT INTO workout_exercises (workout_id, position, user_id, performed_at, exercise_id, superset_group, notes)
                VALUES (?, ?, ?, ?, ?, ?, ?)""", exercises);
        template.batchUpdate("""
                INSERT INTO workout_sets (id, workout_id, exercise_position, position, set_type, weight_kg, reps,
                                          duration_seconds, distance_m, rpe)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""", sets);
    }
}
