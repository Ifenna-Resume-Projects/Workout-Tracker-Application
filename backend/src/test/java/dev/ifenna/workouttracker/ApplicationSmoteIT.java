package dev.ifenna.workouttracker;

import dev.ifenna.workouttracker.support.AbstractIntegrationTest;
import org.junit.jupiter.api.Test;

/**
 * "Smoke test": if the Spring context starts (DB connects, Flyway runs, Hibernate
 * validates the schema, all beans wire), the app is fundamentally healthy.
 */
class ApplicationSmokeIT extends AbstractIntegrationTest {

    @Test
    void contextLoads() {
        // Empty on purpose: the test fails if the application context cannot start.
    }
}
