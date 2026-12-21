package dev.ifenna.workouttracker.application.auth;

import java.util.Optional;
import java.util.UUID;

public interface UserStore {

    /** Creates the user. Empty if the email is already registered, ignoring case. */
    Optional<UUID> insert(String email, String passwordHash, String displayName);

    /** Matches the email ignoring case. */
    Optional<Credentials> findCredentials(String email);

    Optional<UserProfile> findProfile(UUID id);

    record Credentials(UUID userId, String passwordHash) {}
}
