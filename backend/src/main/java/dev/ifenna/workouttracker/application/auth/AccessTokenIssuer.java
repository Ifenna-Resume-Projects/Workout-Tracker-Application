package dev.ifenna.workouttracker.application.auth;

import java.time.Instant;
import java.util.UUID;

/** Signs short-lived access tokens that the API accepts as bearer tokens. */
public interface AccessTokenIssuer {

    AccessToken issue(UUID userId, Instant now);

    record AccessToken(String value, Instant expiresAt) {}
}
