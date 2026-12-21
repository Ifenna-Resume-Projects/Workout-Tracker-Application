package dev.ifenna.workouttracker.adapter.security;

import dev.ifenna.workouttracker.adapter.web.Problems;
import dev.ifenna.workouttracker.application.auth.TooManyAttemptsException;
import dev.ifenna.workouttracker.application.common.RateLimiter;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.time.Duration;
import java.util.Optional;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Per-address limits on the unauthenticated auth endpoints, applied before any password is
 * hashed. Runs after the CORS filter, so a browser can read the 429.
 */
final class AuthRateLimitFilter extends OncePerRequestFilter {

    private final ClientAddress clientAddress;
    private final RateLimiter signIn;
    private final RateLimiter refresh;
    private final Problems problems;

    AuthRateLimitFilter(ClientAddress clientAddress, RateLimiter signIn, RateLimiter refresh, Problems problems) {
        this.clientAddress = clientAddress;
        this.signIn = signIn;
        this.refresh = refresh;
        this.problems = problems;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        return !"POST".equals(request.getMethod()) || limiterFor(request.getRequestURI()) == null;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        Optional<Duration> wait = limiterFor(request.getRequestURI()).tryAcquire(clientAddress.of(request));
        if (wait.isPresent()) {
            response.setHeader(HttpHeaders.RETRY_AFTER, Long.toString(wait.get().toSeconds()));
            problems.write(response, HttpStatus.TOO_MANY_REQUESTS, "Too many attempts",
                    "Too many requests from your network. " + TooManyAttemptsException.tryAgainIn(wait.get()));
            return;
        }
        chain.doFilter(request, response);
    }

    private RateLimiter limiterFor(String path) {
        return switch (path) {
            case "/api/v1/auth/login", "/api/v1/auth/register" -> signIn;
            case "/api/v1/auth/refresh", "/api/v1/auth/logout" -> refresh;
            default -> null;
        };
    }
}
