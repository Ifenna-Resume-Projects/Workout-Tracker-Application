package dev.ifenna.workouttracker.adapter.web;

import static org.assertj.core.api.Assertions.assertThat;

import dev.ifenna.workouttracker.support.IntegrationTest;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

class HealthIT extends IntegrationTest {

    @Autowired
    JdbcClient jdbc;

    @Test
    void reportsOk() {
        var response = http().get("/api/v1/health");
        assertThat(response.statusCode()).isEqualTo(200);
        assertThat(response.body()).isEqualTo("{\"status\":\"ok\"}");
    }

    @Test
    void alsoAnswersRendersDefaultPath() {
        var response = http().get("/healthz");
        assertThat(response.statusCode()).isEqualTo(200);
        assertThat(response.body()).isEqualTo("{\"status\":\"ok\"}");
    }

    @Test
    void appliesMigrationsAtStartup() {
        var failed = jdbc.sql("SELECT count(*) FROM flyway_schema_history WHERE NOT success")
                .query(Long.class).single();
        var applied = jdbc.sql("SELECT count(*) FROM flyway_schema_history WHERE version IS NOT NULL")
                .query(Long.class).single();
        assertThat(failed).isZero();
        assertThat(applied).isPositive();
    }
}
