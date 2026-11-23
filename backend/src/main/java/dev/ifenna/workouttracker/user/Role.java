package dev.ifenna.workouttracker.user;

/** Stored as text in users.role. Spring Security sees these as ROLE_USER / ROLE_ADMIN. */
public enum Role {
    USER,
    ADMIN
}