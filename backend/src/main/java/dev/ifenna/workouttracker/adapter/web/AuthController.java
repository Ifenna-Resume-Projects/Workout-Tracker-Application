package dev.ifenna.workouttracker.adapter.web;

import dev.ifenna.workouttracker.application.auth.AuthService;
import dev.ifenna.workouttracker.application.auth.AuthTokens;
import dev.ifenna.workouttracker.application.auth.UserProfile;
import java.time.Clock;
import java.time.Duration;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
class AuthController {

    private final AuthService auth;
    private final Clock clock;

    AuthController(AuthService auth, Clock clock) {
        this.auth = auth;
        this.clock = clock;
    }

    record RegisterRequest(String email, String password, String displayName) {}

    record LogInRequest(String email, String password) {}

    record RefreshRequest(String refreshToken) {}

    record TokenResponse(
            UUID userId, String tokenType, String accessToken, long expiresIn, String refreshToken, long refreshExpiresIn) {}

    record MeResponse(UUID id, String email, String displayName, String weightUnit) {}

    @PostMapping("/api/v1/auth/register")
    @ResponseStatus(HttpStatus.CREATED)
    TokenResponse register(@RequestBody RegisterRequest request) {
        return response(auth.register(request.email(), request.password(), request.displayName()));
    }

    @PostMapping("/api/v1/auth/login")
    TokenResponse logIn(@RequestBody LogInRequest request) {
        return response(auth.logIn(request.email(), request.password()));
    }

    @PostMapping("/api/v1/auth/refresh")
    TokenResponse refresh(@RequestBody RefreshRequest request) {
        return response(auth.refresh(request.refreshToken()));
    }

    @PostMapping("/api/v1/auth/logout")
    ResponseEntity<Void> logOut(@RequestBody RefreshRequest request) {
        auth.logOut(request.refreshToken());
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/api/v1/me")
    ResponseEntity<MeResponse> me(@AuthenticationPrincipal Jwt jwt) {
        return auth.profile(CurrentUser.id(jwt))
                .map((UserProfile p) -> ResponseEntity.ok(new MeResponse(p.id(), p.email(), p.displayName(), p.weightUnit())))
                .orElseGet(() -> ResponseEntity.status(HttpStatus.UNAUTHORIZED).build());
    }

    private TokenResponse response(AuthTokens tokens) {
        var now = clock.instant();
        return new TokenResponse(
                tokens.userId(),
                "Bearer",
                tokens.accessToken(),
                Duration.between(now, tokens.accessExpiresAt()).toSeconds(),
                tokens.refreshToken(),
                Duration.between(now, tokens.refreshExpiresAt()).toSeconds());
    }
}
