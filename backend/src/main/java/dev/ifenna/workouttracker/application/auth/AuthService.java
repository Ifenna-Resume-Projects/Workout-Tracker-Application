package dev.ifenna.workouttracker.application.auth;

import dev.ifenna.workouttracker.application.common.TransactionRunner;
import dev.ifenna.workouttracker.domain.user.Registration;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;

/**
 * Sign-up, login, and refresh-token rotation.
 *
 * <p>Each refresh token works once: using it returns a new one from the same family. If a
 * token that was already used is presented again, someone has a copy, so the whole family is
 * revoked and the user must log in again. Clients must therefore never refresh twice at once
 * (sync-core serializes refreshes across tabs).
 */
public final class AuthService {

    private static final SecureRandom RANDOM = new SecureRandom();

    private final UserStore users;
    private final RefreshTokenStore refreshTokens;
    private final PasswordHasher hasher;
    private final AccessTokenIssuer accessTokens;
    private final TransactionRunner transactions;
    private final Clock clock;
    private final Duration refreshTokenLifetime;
    private final AuthLimits limits;
    private final AccountSetup setup;

    public AuthService(
            UserStore users,
            RefreshTokenStore refreshTokens,
            PasswordHasher hasher,
            AccessTokenIssuer accessTokens,
            TransactionRunner transactions,
            Clock clock,
            Duration refreshTokenLifetime,
            AuthLimits limits,
            AccountSetup setup) {
        this.users = users;
        this.refreshTokens = refreshTokens;
        this.hasher = hasher;
        this.accessTokens = accessTokens;
        this.transactions = transactions;
        this.clock = clock;
        this.refreshTokenLifetime = refreshTokenLifetime;
        this.limits = limits;
        this.setup = setup;
    }

    /** Creates an account, prepares it (the starter routines), and logs it in. */
    public AuthTokens register(String email, String password, String displayName) {
        Registration registration = Registration.of(email, password, displayName);
        // After validation, so mistakes in the form don't use up the service-wide allowance.
        limits.registrations().tryAcquire("all").ifPresent(wait -> {
            throw new TooManyAttemptsException(
                    "Too many new accounts right now. " + TooManyAttemptsException.tryAgainIn(wait), wait);
        });
        String hash = hasher.hash(registration.password());  // slow, so outside the transaction
        return transactions.inTransaction(() -> {
            UUID userId = users.insert(registration.email(), hash, registration.displayName())
                    .orElseThrow(EmailTakenException::new);
            setup.prepare(userId);
            return startFamily(userId);
        });
    }

    public AuthTokens logIn(String email, String password) {
        if (email == null || password == null) {
            throw new InvalidCredentialsException();
        }
        // Keyed by the address as typed, whether or not the account exists, so the limit
        // reveals nothing about which emails are registered.
        String key = email.strip().toLowerCase(Locale.ROOT);
        limits.failedLogInsPerEmail().check(key).ifPresent(wait -> {
            throw new TooManyAttemptsException(
                    "Too many failed sign-ins for this account. " + TooManyAttemptsException.tryAgainIn(wait), wait);
        });
        Optional<UserStore.Credentials> user = users.findCredentials(email.strip());
        boolean matches = hasher.matches(password, user.map(UserStore.Credentials::passwordHash).orElse(null));
        if (user.isEmpty() || !matches) {
            limits.failedLogInsPerEmail().record(key);
            throw new InvalidCredentialsException();
        }
        limits.failedLogInsPerEmail().reset(key);
        return transactions.inTransaction(() -> startFamily(user.get().userId()));
    }

    /** Exchanges a refresh token for new tokens. */
    public AuthTokens refresh(String refreshToken) {
        if (refreshToken == null || refreshToken.isBlank()) {
            throw new InvalidCredentialsException();
        }
        byte[] hash = sha256(refreshToken);
        // Revoking on reuse must commit, so the outcome is returned and thrown afterwards.
        Optional<AuthTokens> tokens = transactions.inTransaction(() -> {
            Instant now = clock.instant();
            Optional<RefreshTokenStore.StoredToken> found = refreshTokens.findAndLock(hash);
            if (found.isEmpty()) {
                return Optional.empty();
            }
            RefreshTokenStore.StoredToken token = found.get();
            if (token.usedAt() != null || token.revokedAt() != null) {
                refreshTokens.revokeFamily(token.familyId(), now);
                return Optional.empty();
            }
            if (!now.isBefore(token.expiresAt())) {
                return Optional.empty();
            }
            refreshTokens.markUsed(hash, now);
            return Optional.of(issue(token.userId(), token.familyId(), now));
        });
        return tokens.orElseThrow(InvalidCredentialsException::new);
    }

    /** Ends the login the token belongs to. Unknown tokens are ignored. */
    public void logOut(String refreshToken) {
        if (refreshToken == null || refreshToken.isBlank()) {
            return;
        }
        transactions.inTransaction(() -> {
            refreshTokens.findAndLock(sha256(refreshToken))
                    .ifPresent(token -> refreshTokens.revokeFamily(token.familyId(), clock.instant()));
            return null;
        });
    }

    public Optional<UserProfile> profile(UUID userId) {
        return users.findProfile(userId);
    }

    private AuthTokens startFamily(UUID userId) {
        return issue(userId, UUID.randomUUID(), clock.instant());
    }

    private AuthTokens issue(UUID userId, UUID familyId, Instant now) {
        byte[] bytes = new byte[32];
        RANDOM.nextBytes(bytes);
        String refreshToken = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        Instant refreshExpiresAt = now.plus(refreshTokenLifetime);
        refreshTokens.insert(sha256(refreshToken), userId, familyId, refreshExpiresAt);

        AccessTokenIssuer.AccessToken access = accessTokens.issue(userId, now);
        return new AuthTokens(userId, access.value(), access.expiresAt(), refreshToken, refreshExpiresAt);
    }

    static byte[] sha256(String text) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 is always available", e);
        }
    }
}
