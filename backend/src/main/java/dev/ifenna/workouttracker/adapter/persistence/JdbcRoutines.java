package dev.ifenna.workouttracker.adapter.persistence;

import dev.ifenna.workouttracker.adapter.json.SyncJson;
import dev.ifenna.workouttracker.application.sync.Stored;
import dev.ifenna.workouttracker.application.sync.SyncPorts;
import dev.ifenna.workouttracker.domain.routine.RoutineData;
import dev.ifenna.workouttracker.domain.routine.RoutineExercise;
import java.sql.ResultSet;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

@Component
class JdbcRoutines implements SyncPorts.Routines {

    private final JdbcClient jdbc;
    private final JdbcTemplate template;
    private final SyncJson json;

    JdbcRoutines(JdbcClient jdbc, JdbcTemplate template, SyncJson json) {
        this.jdbc = jdbc;
        this.template = template;
        this.json = json;
    }

    @Override
    public Optional<Stored<RoutineData>> find(UUID id) {
        return findMany(List.of(id)).stream().findFirst();
    }

    @Override
    public List<Stored<RoutineData>> findMany(Collection<UUID> ids) {
        if (ids.isEmpty()) {
            return List.of();
        }
        record Root(UUID id, UUID userId, String name, String notes, String folder, int version, Instant updatedAt, Instant deletedAt) {}
        UUID[] array = Jdbc.array(ids);
        List<Root> roots = jdbc.sql("SELECT id, user_id, name, notes, folder, version, updated_at, deleted_at FROM routines WHERE id = ANY(?)")
                .param(array)
                .query((rs, row) -> new Root(Jdbc.uuid(rs, "id"), Jdbc.uuid(rs, "user_id"), rs.getString("name"),
                        rs.getString("notes"), rs.getString("folder"), rs.getInt("version"), Jdbc.instant(rs, "updated_at"), Jdbc.instant(rs, "deleted_at")))
                .list();
        Map<UUID, List<RoutineExercise>> children = new HashMap<>();
        jdbc.sql("""
                SELECT routine_id, exercise_id, superset_group, rest_seconds, notes, planned_sets::text AS planned_sets
                FROM routine_exercises WHERE routine_id = ANY(?) ORDER BY routine_id, position""")
                .param(array)
                .query((ResultSet rs) -> {
                    children.computeIfAbsent(Jdbc.uuid(rs, "routine_id"), k -> new ArrayList<>()).add(new RoutineExercise(
                            Jdbc.uuid(rs, "exercise_id"), Jdbc.integer(rs, "superset_group"), Jdbc.integer(rs, "rest_seconds"),
                            rs.getString("notes"), json.readPlannedSets(rs.getString("planned_sets"))));
                });
        return roots.stream()
                .map(r -> new Stored<>(r.id(), r.userId(), r.version(), r.updatedAt(), r.deletedAt(),
                        new RoutineData(r.name(), r.notes(), r.folder(), children.getOrDefault(r.id(), List.of()))))
                .toList();
    }

    @Override
    public List<Stored<RoutineData>> findLiveByNames(UUID userId, Collection<String> names) {
        List<UUID> ids = jdbc.sql("SELECT id FROM routines WHERE user_id = ? AND deleted_at IS NULL AND name = ANY(?)")
                .params(userId, names.toArray(String[]::new))
                .query((rs, row) -> Jdbc.uuid(rs, "id")).list();
        return findMany(ids);
    }

    @Override
    public void insert(UUID userId, UUID id, RoutineData data, long changeSeq) {
        jdbc.sql("INSERT INTO routines (id, user_id, name, notes, folder, change_seq) VALUES (?, ?, ?, ?, ?, ?)")
                .params(id, userId, data.name(), data.notes(), data.folder(), changeSeq).update();
        insertChildren(id, data);
    }

    @Override
    public void replace(UUID id, RoutineData data, int newVersion, long changeSeq) {
        jdbc.sql("DELETE FROM routine_exercises WHERE routine_id = ?").param(id).update();
        jdbc.sql("""
                UPDATE routines SET name = ?, notes = ?, folder = ?, version = ?, change_seq = ?, updated_at = now(), deleted_at = NULL
                WHERE id = ?""")
                .params(data.name(), data.notes(), data.folder(), newVersion, changeSeq, id).update();
        insertChildren(id, data);
    }

    @Override
    public void delete(UUID id, int newVersion, long changeSeq) {
        jdbc.sql("DELETE FROM routine_exercises WHERE routine_id = ?").param(id).update();
        jdbc.sql("UPDATE routines SET deleted_at = now(), updated_at = now(), version = ?, change_seq = ? WHERE id = ?")
                .params(newVersion, changeSeq, id).update();
    }

    private void insertChildren(UUID id, RoutineData data) {
        List<Object[]> rows = new ArrayList<>();
        for (int i = 0; i < data.exercises().size(); i++) {
            RoutineExercise e = data.exercises().get(i);
            rows.add(new Object[] {id, i, e.exerciseId(), e.supersetGroup(), e.restSeconds(), e.notes(),
                json.toJson(json.plannedSets(e.plannedSets()))});
        }
        template.batchUpdate("""
                INSERT INTO routine_exercises (routine_id, position, exercise_id, superset_group, rest_seconds, notes, planned_sets)
                VALUES (?, ?, ?, ?, ?, ?, ?::jsonb)""", rows);
    }
}
