package dev.ifenna.workouttracker.adapter.persistence;

import dev.ifenna.workouttracker.application.sync.SyncPorts;
import dev.ifenna.workouttracker.domain.common.WireName;
import dev.ifenna.workouttracker.domain.records.LoggedSet;
import dev.ifenna.workouttracker.domain.records.PersonalRecord;
import dev.ifenna.workouttracker.domain.workout.SetType;
import dev.ifenna.workouttracker.domain.workout.SetValues;
import java.util.Collection;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

@Component
class JdbcRecords implements SyncPorts.Records {

    private final JdbcClient jdbc;
    private final JdbcTemplate template;

    JdbcRecords(JdbcClient jdbc, JdbcTemplate template) {
        this.jdbc = jdbc;
        this.template = template;
    }

    @Override
    public List<LoggedSet> history(UUID userId, UUID exerciseId) {
        // Uses workout_exercises_history; query Q5 in docs/perf.md.
        return jdbc.sql("""
                SELECT s.id, we.performed_at, s.set_type, s.weight_kg, s.reps, s.duration_seconds, s.distance_m
                FROM workout_exercises we
                JOIN workout_sets s ON s.workout_id = we.workout_id AND s.exercise_position = we.position
                WHERE we.exercise_id = ? AND we.user_id = ?""")
                .params(exerciseId, userId)
                .query((rs, row) -> new LoggedSet(Jdbc.uuid(rs, "id"), Jdbc.instant(rs, "performed_at"),
                        new SetValues(WireName.parse(SetType.class, rs.getString("set_type")).orElseThrow(),
                                Jdbc.decimal(rs, "weight_kg"), Jdbc.integer(rs, "reps"),
                                Jdbc.integer(rs, "duration_seconds"), Jdbc.decimal(rs, "distance_m"))))
                .list();
    }

    @Override
    public void replace(UUID userId, UUID exerciseId, Collection<PersonalRecord> records) {
        jdbc.sql("DELETE FROM personal_records WHERE user_id = ? AND exercise_id = ?").params(userId, exerciseId).update();
        template.batchUpdate("""
                INSERT INTO personal_records (user_id, exercise_id, record_type, value, set_id, achieved_at)
                VALUES (?, ?, ?, ?, ?, ?)""",
                records.stream().map(r -> new Object[] {userId, exerciseId, r.type().wireName(), r.value(), r.setId(),
                    Jdbc.timestamp(r.achievedAt())}).toList());
    }
}
