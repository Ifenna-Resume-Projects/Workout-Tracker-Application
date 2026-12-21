package dev.ifenna.workouttracker.support;

import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.testcontainers.postgresql.PostgreSQLContainer;

/**
 * Runs the whole application on a random port against a real Postgres, the same major version
 * as Neon. One container is shared by every test class, which keeps the suite fast; tests
 * isolate themselves by creating their own users.
 */
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {
            "app.auth.jwt-secret=dGVzdC1vbmx5LXNlY3JldC10ZXN0LW9ubHktc2VjcmV0LTEyMzQ=",
            // Tests count change_seq from a new account's first push. StarterRoutinesIT turns it on.
            "app.starter-routines=false",
            // Every test signs up from 127.0.0.1. RateLimitIT tests the real limits.
            "app.rate-limit.sign-in-per-address.capacity=100000",
            "app.rate-limit.refresh-per-address.capacity=100000",
            "app.rate-limit.registrations.capacity=100000"
        })
public abstract class IntegrationTest {

    @ServiceConnection
    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("postgres:17");

    static {
        POSTGRES.start();
    }

    @LocalServerPort
    protected int port;

    protected TestHttp http() {
        return new TestHttp(port);
    }
}
