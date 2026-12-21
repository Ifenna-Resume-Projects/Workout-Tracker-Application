package dev.ifenna.workouttracker.adapter.persistence;

import dev.ifenna.workouttracker.application.sync.Stored;
import dev.ifenna.workouttracker.application.sync.SyncPorts;
import dev.ifenna.workouttracker.domain.common.WireName;
import dev.ifenna.workouttracker.domain.exercise.Equipment;
import dev.ifenna.workouttracker.domain.exercise.ExerciseData;
import dev.ifenna.workouttracker.domain.exercise.ExerciseType;
import dev.ifenna.workouttracker.domain.exercise.Muscle;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.Collection;
import java.util.HashMap;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

@Component
class JdbcExercises implements SyncPorts.Exercises {

    private static final String COLUMNS =
            "id, user_id, name, exercise_type, equipment, primary_muscle, version, updated_at, deleted_at";

    private final JdbcClient jdbc;

    JdbcExercises(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public Optional<Stored<ExerciseData>> find(UUID id) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM exercises WHERE id = ?").param(id).query(JdbcExercises::row).optional();
    }

    @Override
    public java.util.List<Stored<ExerciseData>> findMany(Collection<UUID> ids) {
        if (ids.isEmpty()) {
            return java.util.List.of();
        }
        return jdbc.sql("SELECT " + COLUMNS + " FROM exercises WHERE id = ANY(?)").param(Jdbc.array(ids))
                .query(JdbcExercises::row).list();
    }

    @Override
    public java.util.List<Stored<ExerciseData>> builtIns() {
        return jdbc.sql("SELECT " + COLUMNS + " FROM exercises WHERE user_id IS NULL ORDER BY lower(name) COLLATE \"C\", id").query(JdbcExercises::row).list();
    }

    @Override
    public Optional<Stored<ExerciseData>> findLiveByName(UUID userId, String name) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM exercises WHERE user_id = ? AND lower(name) = lower(?) AND deleted_at IS NULL")
                .params(userId, name).query(JdbcExercises::row).optional();
    }

    @Override
    public void insert(UUID userId, UUID id, ExerciseData data, long changeSeq) {
        jdbc.sql("""
                INSERT INTO exercises (id, user_id, name, exercise_type, equipment, primary_muscle, change_seq)
                VALUES (?, ?, ?, ?, ?, ?, ?)""")
                .params(id, userId, data.name(), data.exerciseType().wireName(), data.equipment().wireName(),
                        data.primaryMuscle().wireName(), changeSeq)
                .update();
    }

    @Override
    public void replace(UUID id, ExerciseData data, int newVersion, long changeSeq) {
        jdbc.sql("""
                UPDATE exercises SET name = ?, exercise_type = ?, equipment = ?, primary_muscle = ?,
                       version = ?, change_seq = ?, updated_at = now(), deleted_at = NULL
                WHERE id = ?""")
                .params(data.name(), data.exerciseType().wireName(), data.equipment().wireName(),
                        data.primaryMuscle().wireName(), newVersion, changeSeq, id)
                .update();
    }

    @Override
    public void delete(UUID id, int newVersion, long changeSeq) {
        // Workouts and routines keep referring to it: history must survive.
        jdbc.sql("UPDATE exercises SET deleted_at = now(), updated_at = now(), version = ?, change_seq = ? WHERE id = ?")
                .params(newVersion, changeSeq, id).update();
    }

    @Override
    public boolean hasHistory(UUID exerciseId) {
        return jdbc.sql("SELECT EXISTS (SELECT 1 FROM workout_exercises WHERE exercise_id = ?)")
                .param(exerciseId).query(Boolean.class).single();
    }

    @Override
    public Map<UUID, ExerciseType> findUsable(UUID userId, Collection<UUID> ids) {
        Map<UUID, ExerciseType> types = new HashMap<>();
        if (ids.isEmpty()) {
            return types;
        }
        jdbc.sql("SELECT id, exercise_type FROM exercises WHERE id = ANY(?) AND (user_id IS NULL OR user_id = ?)")
                .params(Jdbc.array(ids), userId)
                .query((ResultSet rs) -> {
                    types.put(Jdbc.uuid(rs, "id"), WireName.parse(ExerciseType.class, rs.getString("exercise_type")).orElseThrow());
                });
        return types;
    }

    private static Stored<ExerciseData> row(ResultSet rs, int row) throws SQLException {
        ExerciseData data = new ExerciseData(
                rs.getString("name"),
                WireName.parse(ExerciseType.class, rs.getString("exercise_type")).orElseThrow(),
                WireName.parse(Equipment.class, rs.getString("equipment")).orElseThrow(),
                WireName.parse(Muscle.class, rs.getString("primary_muscle")).orElseThrow());
        return new Stored<>(Jdbc.uuid(rs, "id"), Jdbc.uuid(rs, "user_id"), rs.getInt("version"),
                Jdbc.instant(rs, "updated_at"), Jdbc.instant(rs, "deleted_at"), data);
    }
}
