package dev.ifenna.workouttracker.user.dto;

import dev.ifenna.workouttracker.user.Role;
import dev.ifenna.workouttracker.user.User;

import java.time.Instant;
import java.util.UUID;

/** Public view of a user. Note: NO passwordHash. That's why DTOs exist. */
public record UserResponse(
        UUID id,
        String email,
        String displayName,
        Role role,
        Instant createdAt
) {
    /** Static factory: keeps entity-to-DTO mapping next to the DTO it produces. */
    public static UserResponse from(User user) {
        return new UserResponse(user.getId(), user.getEmail(), user.getDisplayName(),
                user.getRole(), user.getCreatedAt());
    }
}