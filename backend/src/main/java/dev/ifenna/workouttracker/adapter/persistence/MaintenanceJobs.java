package dev.ifenna.workouttracker.adapter.persistence;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Deletes data past its retention (see docs/sync-protocol.md). Runs only while the service is
 * awake, which on Render's free tier is enough: data only accumulates while it's awake too.
 */
@Component
class MaintenanceJobs {

    private static final Logger log = LoggerFactory.getLogger(MaintenanceJobs.class);

    private final JdbcClient jdbc;

    MaintenanceJobs(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Scheduled(initialDelayString = "PT5M", fixedDelayString = "PT1H")
    void deleteExpired() {
        int keys = jdbc.sql("DELETE FROM idempotency_records WHERE expires_at < now()").update();
        int mutations = jdbc.sql("DELETE FROM sync_mutations WHERE received_at < now() - interval '90 days'").update();
        int tokens = jdbc.sql("DELETE FROM refresh_tokens WHERE expires_at < now() - interval '1 day'").update();
        if (keys + mutations + tokens > 0) {
            log.info("Deleted expired rows: {} idempotency keys, {} ledger entries, {} refresh tokens", keys, mutations, tokens);
        }
    }
}
