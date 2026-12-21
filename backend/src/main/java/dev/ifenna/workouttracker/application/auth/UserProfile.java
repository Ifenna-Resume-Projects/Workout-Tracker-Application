package dev.ifenna.workouttracker.application.auth;

import java.util.UUID;

public record UserProfile(UUID id, String email, String displayName, String weightUnit) {}
