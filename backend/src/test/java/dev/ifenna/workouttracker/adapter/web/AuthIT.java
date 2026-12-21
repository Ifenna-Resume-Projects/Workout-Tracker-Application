package dev.ifenna.workouttracker.adapter.web;

import static org.assertj.core.api.Assertions.assertThat;

import dev.ifenna.workouttracker.support.IntegrationTest;
import dev.ifenna.workouttracker.support.Json;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import tools.jackson.databind.JsonNode;

class AuthIT extends IntegrationTest {

    @Autowired
    JdbcClient jdbc;

    private final String email = "user-" + UUID.randomUUID() + "@example.com";

    private JsonNode register() {
        var response = http().post("/api/v1/auth/register", Json.write(Map.of(
                "email", email, "password", "correct horse", "display_name", "Sam")));
        assertThat(response.statusCode()).isEqualTo(201);
        return Json.parse(response.body());
    }

    @Test
    void registeredUserCanCallProtectedEndpoints() {
        JsonNode tokens = register();
        assertThat(tokens.get("token_type").asString()).isEqualTo("Bearer");
        assertThat(tokens.get("expires_in").asLong()).isBetween(890L, 900L);

        var me = http().header("Authorization", "Bearer " + tokens.get("access_token").asString()).get("/api/v1/me");
        assertThat(me.statusCode()).isEqualTo(200);
        assertThat(Json.parse(me.body()).get("email").asString()).isEqualTo(email);
        assertThat(Json.parse(me.body()).get("display_name").asString()).isEqualTo("Sam");
    }

    @Test
    void storesOnlyHashes() {
        JsonNode tokens = register();
        String passwordHash = jdbc.sql("SELECT password_hash FROM users WHERE email = ?").param(email).query(String.class).single();
        assertThat(passwordHash).startsWith("$argon2id$");
        Long matches = jdbc.sql("SELECT count(*) FROM refresh_tokens WHERE token_hash = convert_to(?, 'UTF8')")
                .param(tokens.get("refresh_token").asString()).query(Long.class).single();
        assertThat(matches).isZero();
    }

    @Test
    void protectedEndpointsNeedAValidToken() {
        for (String header : new String[] {null, "Bearer nonsense", "Bearer " + forgedToken()}) {
            var client = http();
            if (header != null) {
                client.header("Authorization", header);
            }
            var response = client.get("/api/v1/me");
            assertThat(response.statusCode()).as(String.valueOf(header)).isEqualTo(401);
            assertThat(response.headers().firstValue("Content-Type")).hasValueSatisfying(
                    type -> assertThat(type).startsWith("application/problem+json"));
        }
    }

    @Test
    void duplicateEmailIsAConflict() {
        register();
        var response = http().post("/api/v1/auth/register", Json.write(Map.of(
                "email", email.toUpperCase(), "password", "another password", "display_name", "Sam")));
        assertThat(response.statusCode()).isEqualTo(409);
    }

    @Test
    void invalidRegistrationListsEveryProblem() {
        var response = http().post("/api/v1/auth/register", "{\"email\":\"nope\",\"password\":\"short\"}");
        assertThat(response.statusCode()).isEqualTo(400);
        assertThat(Json.parse(response.body()).get("errors")).hasSize(3);
    }

    @Test
    void malformedJsonIsABadRequest() {
        assertThat(http().post("/api/v1/auth/login", "{").statusCode()).isEqualTo(400);
    }

    @Test
    void logInRefreshAndReuseDetection() {
        register();
        var wrong = http().post("/api/v1/auth/login", Json.write(Map.of("email", email, "password", "wrong horse")));
        assertThat(wrong.statusCode()).isEqualTo(401);

        var login = http().post("/api/v1/auth/login", Json.write(Map.of("email", email, "password", "correct horse")));
        assertThat(login.statusCode()).isEqualTo(200);
        String first = Json.parse(login.body()).get("refresh_token").asString();

        var refreshed = http().post("/api/v1/auth/refresh", Json.write(Map.of("refresh_token", first)));
        assertThat(refreshed.statusCode()).isEqualTo(200);
        String second = Json.parse(refreshed.body()).get("refresh_token").asString();

        assertThat(http().post("/api/v1/auth/refresh", Json.write(Map.of("refresh_token", first))).statusCode()).isEqualTo(401);
        assertThat(http().post("/api/v1/auth/refresh", Json.write(Map.of("refresh_token", second))).statusCode()).isEqualTo(401);
    }

    @Test
    void logOutRevokesTheRefreshToken() {
        String refresh = register().get("refresh_token").asString();
        assertThat(http().post("/api/v1/auth/logout", Json.write(Map.of("refresh_token", refresh))).statusCode()).isEqualTo(204);
        assertThat(http().post("/api/v1/auth/refresh", Json.write(Map.of("refresh_token", refresh))).statusCode()).isEqualTo(401);
    }

    @Test
    void corsAllowsOnlyConfiguredOrigins() {
        var allowed = http().header("Origin", "http://localhost:5173").get("/api/v1/health");
        assertThat(allowed.headers().firstValue("Access-Control-Allow-Origin")).hasValue("http://localhost:5173");
        var other = http().header("Origin", "https://evil.example").get("/api/v1/health");
        assertThat(other.statusCode()).isEqualTo(403);
    }

    /** A well-formed token signed with the wrong key. */
    private static String forgedToken() {
        return "eyJhbGciOiJIUzI1NiJ9.eyJpc3MiOiJ3b3Jrb3V0LXRyYWNrZXIiLCJzdWIiOiIwMDAwMDAwMC0wMDAwLTAwMDAtMDAwMC0wMDAwMDAwMDAwMDAiLCJleHAiOjQxMDI0NDQ4MDB9."
                + "c2lnbmVkLXdpdGgtdGhlLXdyb25nLWtleS1zaWduZWQtd2l0aA";
    }
}
