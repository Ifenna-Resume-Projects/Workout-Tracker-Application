package dev.ifenna.workouttracker.user.dto;

import java.time.Instant;

/** Returned by register and login. tokenType "Bearer" tells clients how to send it. */
public record AuthResponse(
        String accessToken,
        String tokenType,
        Instant expiresAt,
        UserResponse user
) {
}