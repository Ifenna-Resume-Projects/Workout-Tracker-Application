package dev.ifenna.workouttracker.adapter.persistence;

import dev.ifenna.workouttracker.application.sync.SyncPorts;
import dev.ifenna.workouttracker.domain.common.WireName;
import dev.ifenna.workouttracker.domain.sync.EntityType;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

@Component
class JdbcChanges implements SyncPorts.Changes {

    // Each branch reads its (user_id, change_seq) index in order and stops at the limit; the
    // outer sort merges at most 3 × limit rows. change_seq is unique per user across all three.
    private static final String SQL = """
            SELECT entity, id, change_seq FROM (
              (SELECT 'exercise' AS entity, id, change_seq FROM exercises
               WHERE user_id = :user AND change_seq > :cursor ORDER BY change_seq LIMIT :limit)
              UNION ALL
              (SELECT 'routine', id, change_seq FROM routines
               WHERE user_id = :user AND change_seq > :cursor ORDER BY change_seq LIMIT :limit)
              UNION ALL
              (SELECT 'workout', id, change_seq FROM workouts
               WHERE user_id = :user AND change_seq > :cursor ORDER BY change_seq LIMIT :limit)
            ) changed
            ORDER BY change_seq
            LIMIT :limit""";

    private final JdbcClient jdbc;

    JdbcChanges(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public List<ChangeRef> after(UUID userId, long cursor, int limit) {
        return jdbc.sql(SQL)
                .param("user", userId)
                .param("cursor", cursor)
                .param("limit", limit)
                .query((rs, row) -> new ChangeRef(
                        WireName.parse(EntityType.class, rs.getString("entity")).orElseThrow(),
                        Jdbc.uuid(rs, "id"),
                        rs.getLong("change_seq")))
                .list();
    }
}
