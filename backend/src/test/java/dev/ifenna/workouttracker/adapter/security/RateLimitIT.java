package dev.ifenna.workouttracker.adapter.security;

import static org.assertj.core.api.Assertions.assertThat;

import dev.ifenna.workouttracker.support.IntegrationTest;
import dev.ifenna.workouttracker.support.Json;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.test.context.TestPropertySource;

/** The limits on the auth endpoints, through HTTP, behind a proxy that appends X-Forwarded-For. */
@TestPropertySource(properties = {
    "app.rate-limit.client-ip-header=X-Forwarded-For",
    "app.rate-limit.trusted-proxy-hops=1",
    "app.rate-limit.sign-in-per-address.capacity=3",
    "app.rate-limit.sign-in-per-address.period=1h",
    "app.rate-limit.failed-log-ins-per-email.capacity=2",
    "app.auth.allowed-origins=https://app.example.test"
})
class RateLimitIT extends IntegrationTest {

    private static String wrongPassword(String email) {
        return Json.write(Map.of("email", email, "password", "wrong horse"));
    }

    @Test
    void limitsEachAddressAndSaysWhenToRetry() {
        String email = "limit-" + UUID.randomUUID() + "@example.com";
        var proxied = http().header("X-Forwarded-For", "198.51.100.7").header("Origin", "https://app.example.test");
        for (int i = 0; i < 3; i++) {
            // Different accounts each time, so only the address limit applies.
            assertThat(proxied.post("/api/v1/auth/login", wrongPassword(i + email)).statusCode()).isEqualTo(401);
        }
        var refused = proxied.post("/api/v1/auth/login", wrongPassword("other-" + email));
        assertThat(refused.statusCode()).isEqualTo(429);
        assertThat(refused.headers().firstValue("Retry-After")).contains("1200");
        assertThat(Json.parse(refused.body()).get("detail").asString())
                .isEqualTo("Too many requests from your network. Try again in 20 minutes.");
        // CORS headers are on it, so a browser can read it.
        assertThat(refused.headers().firstValue("Access-Control-Allow-Origin")).contains("https://app.example.test");

        // Another address is unaffected.
        var elsewhere = http().header("X-Forwarded-For", "198.51.100.8");
        assertThat(elsewhere.post("/api/v1/auth/login", wrongPassword("x-" + email)).statusCode()).isEqualTo(401);
    }

    @Test
    void ignoresAddressesTheClientWroteItself() {
        String email = "spoof-" + UUID.randomUUID() + "@example.com";
        // The proxy appends the real address. Anything to its left came from the client.
        for (int i = 0; i < 3; i++) {
            var spoofed = http().header("X-Forwarded-For", "10.0.0." + i + ", 203.0.113.9");
            assertThat(spoofed.post("/api/v1/auth/login", wrongPassword(i + email)).statusCode()).isEqualTo(401);
        }
        var fourth = http().header("X-Forwarded-For", "10.0.0.99, 203.0.113.9");
        assertThat(fourth.post("/api/v1/auth/login", wrongPassword("4" + email)).statusCode()).isEqualTo(429);
    }

    @Test
    void locksAnAccountAfterRepeatedFailuresFromAnywhere() {
        String email = "lock-" + UUID.randomUUID() + "@example.com";
        var register = http().header("X-Forwarded-For", "192.0.2.1").post("/api/v1/auth/register",
                Json.write(Map.of("email", email, "password", "correct horse", "display_name", "Lock")));
        assertThat(register.statusCode()).isEqualTo(201);
        assertThat(http().header("X-Forwarded-For", "192.0.2.2").post("/api/v1/auth/login", wrongPassword(email)).statusCode())
                .isEqualTo(401);
        assertThat(http().header("X-Forwarded-For", "192.0.2.3").post("/api/v1/auth/login", wrongPassword(email)).statusCode())
                .isEqualTo(401);
        var locked = http().header("X-Forwarded-For", "192.0.2.4").post("/api/v1/auth/login",
                Json.write(Map.of("email", email, "password", "correct horse")));
        assertThat(locked.statusCode()).isEqualTo(429);
        assertThat(locked.headers().firstValue("Retry-After")).contains("900");
        assertThat(Json.parse(locked.body()).get("title").asString()).isEqualTo("Too many attempts");
    }
}
