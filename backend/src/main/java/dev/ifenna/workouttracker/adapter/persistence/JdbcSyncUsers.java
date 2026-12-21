package dev.ifenna.workouttracker.adapter.persistence;

import dev.ifenna.workouttracker.application.sync.SyncPorts;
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
}
