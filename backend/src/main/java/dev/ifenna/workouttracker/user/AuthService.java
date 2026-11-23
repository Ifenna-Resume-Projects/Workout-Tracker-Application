package dev.ifenna.workouttracker.user;

import dev.ifenna.workouttracker.common.exception.ConflictException;
import dev.ifenna.workouttracker.user.TokenService.IssuedToken;
import dev.ifenna.workouttracker.user.dto.AuthResponse;
import dev.ifenna.workouttracker.user.dto.LoginRequest;
import dev.ifenna.workouttracker.user.dto.RegisterRequest;
import dev.ifenna.workouttracker.user.dto.UserResponse;
import org.springframework.security.authentication.BadCredentialsException;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.Locale;

/**
 * Business logic for registration and login. Services hold the rules;
 * controllers only translate HTTP to and from method calls.
 */
@Service
public class AuthService {

    private final UserRepository userRepository;
    private final PasswordEncoder passwordEncoder;
    private final TokenService tokenService;

    public AuthService(UserRepository userRepository, PasswordEncoder passwordEncoder, TokenService tokenService) {
        this.userRepository = userRepository;
        this.passwordEncoder = passwordEncoder;
        this.tokenService = tokenService;
    }

    /**
     * @Transactional: everything inside runs in one DB transaction. A RuntimeException
     * rolls it all back.
     */
    @Transactional
    public AuthResponse register(RegisterRequest request) {
        String email = normalizeEmail(request.email());

        // Friendly check first. The DB unique constraint is the real guarantee
        // (two parallel requests could both pass this check).
        if (userRepository.existsByEmail(email)) {
            throw new ConflictException("An account with this email already exists");
        }

        User user = new User(email, passwordEncoder.encode(request.password()),
                request.displayName().trim(), Role.USER);

        // saveAndFlush sends the INSERT now, so a unique-constraint violation surfaces
        // here (and becomes a 409) instead of at commit time.
        User saved = userRepository.saveAndFlush(user);
        return toAuthResponse(saved);
    }

    @Transactional(readOnly = true)   // readOnly: hint to Hibernate/DB, skips dirty checking
    public AuthResponse login(LoginRequest request) {
        // Same error for "no such email" and "wrong password", so attackers can't
        // discover which emails are registered.
        User user = userRepository.findByEmail(normalizeEmail(request.email()))
                .filter(u -> passwordEncoder.matches(request.password(), u.getPasswordHash()))
                .orElseThrow(() -> new BadCredentialsException("Invalid email or password"));
        return toAuthResponse(user);
    }

    private AuthResponse toAuthResponse(User user) {
        IssuedToken token = tokenService.issue(user);
        return new AuthResponse(token.value(), "Bearer", token.expiresAt(), UserResponse.from(user));
    }

    /** "  Ifenna@Mail.com " and "ifenna@mail.com" must be the same account. */
    private static String normalizeEmail(String email) {
        return email.trim().toLowerCase(Locale.ROOT);
    }
}