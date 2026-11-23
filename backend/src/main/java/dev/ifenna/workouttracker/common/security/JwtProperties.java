package dev.ifenna.workouttracker.common.security;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

import java.time.Duration;

/**
 * Type-safe binding of the "app.jwt.*" block in application.yml.
 * Better than scattering @Value("${...}") everywhere: one place, validated, testable.
 *
 * @Validated makes startup FAIL if the secret is missing or too short ("fail fast").
 * You find out at deploy time, not when the first user tries to log in.
 */
@Validated
@ConfigurationProperties(prefix = "app.jwt")
public record JwtProperties(
        @NotBlank @Size(min = 32, message = "must be at least 32 characters for HS256") String secret,
        @NotBlank String issuer,
        @NotNull Duration expiration   // "60m" in YAML is converted to Duration automatically
) {
}