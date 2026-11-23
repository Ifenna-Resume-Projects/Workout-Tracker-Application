package dev.ifenna.workouttracker.user.dto;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/**
 * JSON body for POST /api/v1/auth/register. Constraints are checked when the
 * controller parameter is annotated @Valid. Failures produce our 400 "errors" map.
 */
public record RegisterRequest(
        @NotBlank @Email @Size(max = 255) String email,
        // BCrypt only uses the first 72 bytes of a password (newer Spring versions reject
        // longer ones), so cap it explicitly.
        @NotBlank @Size(min = 8, max = 72) String password,
        @NotBlank @Size(max = 50) String displayName
) {
}