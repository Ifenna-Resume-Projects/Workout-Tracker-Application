package dev.ifenna.workouttracker.user;

import dev.ifenna.workouttracker.user.dto.AuthResponse;
import dev.ifenna.workouttracker.user.dto.LoginRequest;
import dev.ifenna.workouttracker.user.dto.RegisterRequest;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * Thin controller: parse/validate input, call the service, return a DTO.
 * No business logic here. That makes logic testable without HTTP.
 *
 * /api/v1: versioning the URL lets you ship breaking changes as /v2 later.
 */
@RestController
@RequestMapping("/api/v1/auth")
@Tag(name = "Authentication")   // groups endpoints in Swagger UI
public class AuthController {

    private final AuthService authService;

    public AuthController(AuthService authService) {
        this.authService = authService;
    }

    @PostMapping("/register")
    @ResponseStatus(HttpStatus.CREATED)   // 201: a new resource (account) was created
    @Operation(summary = "Create an account and receive an access token")
    public AuthResponse register(@Valid @RequestBody RegisterRequest request) {
        return authService.register(request);
    }

    @PostMapping("/login")
    @Operation(summary = "Log in with email and password")
    public AuthResponse login(@Valid @RequestBody LoginRequest request) {
        return authService.login(request);
    }
}