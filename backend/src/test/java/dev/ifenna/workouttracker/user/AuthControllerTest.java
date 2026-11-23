package dev.ifenna.workouttracker.user;

import dev.ifenna.workouttracker.common.security.JwtConfig;
import dev.ifenna.workouttracker.common.security.SecurityConfig;
import dev.ifenna.workouttracker.user.dto.AuthResponse;
import dev.ifenna.workouttracker.user.dto.UserResponse;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

import java.time.Instant;
import java.util.UUID;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * @WebMvcTest = "slice" test: starts ONLY the web layer (this controller, JSON,
 * validation, @RestControllerAdvice). No database, no services, so it's fast.
 * We @Import our security config so the real access rules apply.
 * @MockitoBean puts a Mockito mock into the Spring context in place of the real service.
 */
@WebMvcTest(AuthController.class)
@Import({SecurityConfig.class, JwtConfig.class})
@ActiveProfiles("test")
class AuthControllerTest {

    @Autowired
    MockMvc mockMvc;

    @MockitoBean
    AuthService authService;

    @Test
    void registerReturns400WithFieldErrorsForInvalidBody() throws Exception {
        mockMvc.perform(post("/api/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"email": "not-an-email", "password": "short", "displayName": ""}
                                """))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.title").value("Validation failed"))
                .andExpect(jsonPath("$.errors.email").exists())
                .andExpect(jsonPath("$.errors.password").exists())
                .andExpect(jsonPath("$.errors.displayName").exists());

        verifyNoInteractions(authService);   // validation stopped it before the service
    }

    @Test
    void registerReturns201WithToken() throws Exception {
        var user = new UserResponse(UUID.randomUUID(), "a@test.com", "A", Role.USER, Instant.now());
        when(authService.register(any())).thenReturn(new AuthResponse("token-123", "Bearer", Instant.now(), user));

        mockMvc.perform(post("/api/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"email": "a@test.com", "password": "password123", "displayName": "A"}
                                """))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.accessToken").value("token-123"))
                .andExpect(jsonPath("$.user.email").value("a@test.com"));
    }
}