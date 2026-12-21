package dev.ifenna.workouttracker.adapter.security;

import java.time.Duration;
import java.util.Base64;
import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * @param jwtSecret base64 of at least 32 random bytes; signs access tokens
 * @param allowedOrigins web origins allowed to call the API from a browser
 */
@ConfigurationProperties("app.auth")
public record AuthProperties(
        String jwtSecret, Duration accessTokenLifetime, Duration refreshTokenLifetime, List<String> allowedOrigins) {

    public AuthProperties {
        if (jwtSecret == null || jwtSecret.isBlank()) {
            throw new IllegalStateException("Set JWT_SECRET to base64 of at least 32 random bytes (openssl rand -base64 32)");
        }
        if (Base64.getDecoder().decode(jwtSecret).length < 32) {
            throw new IllegalStateException("JWT_SECRET must decode to at least 32 bytes");
        }
        allowedOrigins = allowedOrigins == null ? List.of() : List.copyOf(allowedOrigins);
    }

    byte[] jwtKey() {
        return Base64.getDecoder().decode(jwtSecret);
    }

    @Override
    public String toString() {
        return "AuthProperties[accessTokenLifetime=" + accessTokenLifetime + ", refreshTokenLifetime="
                + refreshTokenLifetime + ", allowedOrigins=" + allowedOrigins + "]";
    }
}
