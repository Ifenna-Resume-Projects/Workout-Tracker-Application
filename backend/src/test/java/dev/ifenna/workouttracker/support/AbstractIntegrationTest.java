package dev.ifenna.workouttracker.support;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.testcontainers.containers.PostgreSQLContainer;

/**
 * Base class for full-stack integration tests (*IT.java).
 *
 * @SpringBootTest       starts the whole application context (all beans, real security).
 * @AutoConfigureMockMvc gives us MockMvc to send HTTP requests without a real network port.
 * @ActiveProfiles       loads application-test.yml.
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
public abstract class AbstractIntegrationTest {

    // @ServiceConnection: Spring Boot reads the container's JDBC URL/user/password and
    // configures the DataSource for us. No manual @DynamicPropertySource needed.
    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = PostgresTestContainer.INSTANCE;

    @Autowired
    protected MockMvc mockMvc;
}
