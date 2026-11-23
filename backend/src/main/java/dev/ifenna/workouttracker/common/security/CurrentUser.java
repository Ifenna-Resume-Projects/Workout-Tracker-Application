package dev.ifenna.workouttracker.common.security;

import org.springframework.security.oauth2.jwt.Jwt;

import java.util.UUID;

/**
 * The token's "sub" (subject) claim holds the user's id. Controllers receive the
 * verified token via @AuthenticationPrincipal Jwt jwt and call CurrentUser.id(jwt).
 *
 * IMPORTANT: the user id ALWAYS comes from the verified token, never from the request
 * body or URL. Otherwise a user could act as someone else just by changing an id.
 */
public final class CurrentUser {

    private CurrentUser() {
    }

    public static UUID id(Jwt jwt) {
        return UUID.fromString(jwt.getSubject());
    }
}