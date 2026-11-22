package dev.ifenna.workouttracker.support;

import org.testcontainers.containers.PostgreSQLContainer;

/**
 * ONE Postgres container shared by every integration test in the JVM.
 *
 * Why not @Testcontainers/@Container per class? That stops the container after each
 * test class, but Spring caches the application context between classes. The next
 * class would get a cached context pointing at a dead database. A static singleton
 * avoids that and is also much faster (container starts once).
 * Testcontainers' "Ryuk" helper removes the container when the JVM exits.
 */
public final class PostgresTestContainer {

    public static final PostgreSQLContainer<?> INSTANCE =
            new PostgreSQLContainer<>("postgres:16-alpine");   // same version as docker-compose

    static {
        INSTANCE.start();
    }

    private PostgresTestContainer() {
    }
}
