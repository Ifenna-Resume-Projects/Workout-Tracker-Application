package dev.ifenna.workouttracker.adapter.web;

import java.util.UUID;
import org.springframework.security.oauth2.jwt.Jwt;

final class CurrentUser {

    private CurrentUser() {}

    /** The user an access token was issued to. Its subject is always a user id. */
    static UUID id(Jwt jwt) {
        return UUID.fromString(jwt.getSubject());
    }
}
