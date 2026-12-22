package dev.ifenna.workouttracker.adapter.persistence;

import dev.ifenna.workouttracker.application.sync.SyncPorts;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

@Component
class JdbcSyncUsers implements SyncPorts.Users {

    private final JdbcClient jdbc;

    JdbcSyncUsers(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public boolean lock(UUID userId) {
        return jdbc.sql("SELECT 1 FROM users WHERE id = ? FOR UPDATE").param(userId).query(Integer.class).optional().isPresent();
    }

    @Override
    public long nextChangeSeq(UUID userId) {
        return jdbc.sql("UPDATE users SET change_seq = change_seq + 1 WHERE id = ? RETURNING change_seq")
                .param(userId).query(Long.class).single();
    }

    @Override
    public int starterRoutinesVersion(UUID userId) {
        return jdbc.sql("SELECT starter_routines_version FROM users WHERE id = ?").param(userId).query(Integer.class).single();
    }

    @Override
    public void setStarterRoutinesVersion(UUID userId, int version) {
        jdbc.sql("UPDATE users SET starter_routines_version = ? WHERE id = ?").params(version, userId).update();
    }

    @Override
    public List<UUID> belowStarterRoutinesVersion(int version, int limit) {
        return jdbc.sql("SELECT id FROM users WHERE starter_routines_version < ? ORDER BY id LIMIT ?")
                .params(version, limit).query((rs, row) -> Jdbc.uuid(rs, "id")).list();
    }
}
