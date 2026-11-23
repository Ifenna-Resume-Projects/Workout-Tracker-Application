package dev.ifenna.workouttracker.user;

import dev.ifenna.workouttracker.common.exception.ConflictException;
import dev.ifenna.workouttracker.user.TokenService.IssuedToken;
import dev.ifenna.workouttracker.user.dto.LoginRequest;
import dev.ifenna.workouttracker.user.dto.RegisterRequest;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.security.authentication.BadCredentialsException;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;

import java.time.Instant;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Unit test: the class under test is real, its dependencies are Mockito fakes.
 * Runs in milliseconds and tests ONLY AuthService's logic.
 * Structure of each test: given (setup) / when (call) / then (assert).
 */
@ExtendWith(MockitoExtension.class)
class AuthServiceTest {

    @Mock
    UserRepository userRepository;
    @Mock
    TokenService tokenService;

    // A real encoder (strength 4 = fast for tests), so we test actual hashing behaviour.
    PasswordEncoder passwordEncoder = new BCryptPasswordEncoder(4);
    AuthService authService;

    @BeforeEach
    void setUp() {
        authService = new AuthService(userRepository, passwordEncoder, tokenService);
    }

    @Test
    void registerRejectsDuplicateEmail() {
        when(userRepository.existsByEmail("taken@test.com")).thenReturn(true);

        assertThatThrownBy(() -> authService.register(
                new RegisterRequest("  Taken@Test.com ", "password123", "Ifenna")))
                .isInstanceOf(ConflictException.class);

        verify(userRepository, never()).saveAndFlush(any());   // nothing was saved
    }

    @Test
    void registerNormalizesEmailAndHashesPassword() {
        when(userRepository.existsByEmail("new@test.com")).thenReturn(false);
        when(userRepository.saveAndFlush(any(User.class))).thenAnswer(inv -> inv.getArgument(0));
        when(tokenService.issue(any(User.class))).thenReturn(new IssuedToken("token", Instant.now()));

        var response = authService.register(new RegisterRequest(" New@Test.com", "password123", "Ifenna"));

        // ArgumentCaptor grabs the object passed to the mock so we can inspect it.
        ArgumentCaptor<User> saved = ArgumentCaptor.forClass(User.class);
        verify(userRepository).saveAndFlush(saved.capture());
        assertThat(saved.getValue().getEmail()).isEqualTo("new@test.com");
        assertThat(saved.getValue().getPasswordHash()).isNotEqualTo("password123");
        assertThat(passwordEncoder.matches("password123", saved.getValue().getPasswordHash())).isTrue();
        assertThat(saved.getValue().getRole()).isEqualTo(Role.USER);
        assertThat(response.accessToken()).isEqualTo("token");
    }

    @Test
    void loginFailsWithWrongPassword() {
        User user = new User("a@test.com", passwordEncoder.encode("correct-password"), "A", Role.USER);
        when(userRepository.findByEmail("a@test.com")).thenReturn(Optional.of(user));

        assertThatThrownBy(() -> authService.login(new LoginRequest("a@test.com", "wrong-password")))
                .isInstanceOf(BadCredentialsException.class);
    }

    @Test
    void loginFailsForUnknownEmailWithSameError() {
        when(userRepository.findByEmail("ghost@test.com")).thenReturn(Optional.empty());

        assertThatThrownBy(() -> authService.login(new LoginRequest("ghost@test.com", "whatever1")))
                .isInstanceOf(BadCredentialsException.class)
                .hasMessage("Invalid email or password");
    }
}