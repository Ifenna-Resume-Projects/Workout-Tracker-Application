package dev.ifenna.workouttracker.support;

import com.jayway.jsonpath.JsonPath;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.testcontainers.postgresql.PostgreSQLContainer;

import java.util.UUID;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
public abstract class AbstractIntegrationTest {

    @ServiceConnection
    static final PostgreSQLContainer POSTGRES = PostgresTestContainer.INSTANCE;

    protected static final String PASSWORD = "password123";

    @Autowired
    protected MockMvc mockMvc;

    /** Registers a brand-new random user and returns their access token. */
    protected String registerAndGetToken() throws Exception {
        // Random email: tests share one database, so each test creates its own data
        // and never depends on other tests' leftovers.
        return register("user-" + UUID.randomUUID() + "@test.com");
    }

    protected String register(String email) throws Exception {
        String body = """
                {"email": "%s", "password": "%s", "displayName": "Test User"}
                """.formatted(email, PASSWORD);   // Java text block + formatted()

        String response = mockMvc.perform(post("/api/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();

        return JsonPath.read(response, "$.accessToken");   // pull one field out of the JSON
    }

    protected static String bearer(String token) {
        return "Bearer " + token;
    }
}