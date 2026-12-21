package dev.ifenna.workouttracker.adapter.persistence;

import dev.ifenna.workouttracker.application.auth.UserProfile;
import dev.ifenna.workouttracker.application.auth.UserStore;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

@Component
class JdbcUserStore implements UserStore {

    private final JdbcClient jdbc;

    JdbcUserStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public Optional<UUID> insert(String email, String passwordHash, String displayName) {
        // The conflict target names users_email_key, so a taken email is a normal outcome,
        // not an exception that would abort the transaction.
        return jdbc.sql("""
                INSERT INTO users (email, password_hash, display_name) VALUES (?, ?, ?)
                ON CONFLICT ((lower(email))) DO NOTHING
                RETURNING id""")
                .params(email, passwordHash, displayName)
                .query(UUID.class)
                .optional();
    }

    @Override
    public Optional<Credentials> findCredentials(String email) {
        return jdbc.sql("SELECT id, password_hash FROM users WHERE lower(email) = lower(?)")
                .param(email)
                .query((rs, row) -> new Credentials(rs.getObject("id", UUID.class), rs.getString("password_hash")))
                .optional();
    }

    @Override
    public Optional<UserProfile> findProfile(UUID id) {
        return jdbc.sql("SELECT id, email, display_name, weight_unit FROM users WHERE id = ?")
                .param(id)
                .query((rs, row) -> new UserProfile(
                        rs.getObject("id", UUID.class),
                        rs.getString("email"),
                        rs.getString("display_name"),
                        rs.getString("weight_unit")))
                .optional();
    }
}
