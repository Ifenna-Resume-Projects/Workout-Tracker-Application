package dev.ifenna.workouttracker.application.auth;

import java.time.Instant;
import java.util.UUID;

public record AuthTokens(
        UUID userId, String accessToken, Instant accessExpiresAt, String refreshToken, Instant refreshExpiresAt) {

    @Override
    public String toString() {
        return "AuthTokens[userId=" + userId + "]";  // never the tokens
    }
}
