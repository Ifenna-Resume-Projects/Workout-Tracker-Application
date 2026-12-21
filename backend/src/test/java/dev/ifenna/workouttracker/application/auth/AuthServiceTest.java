package dev.ifenna.workouttracker.application.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.ifenna.workouttracker.application.common.RateLimiter;
import dev.ifenna.workouttracker.application.common.TransactionRunner;
import java.nio.ByteBuffer;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.HashMap;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Supplier;
import org.junit.jupiter.api.Test;

/** The rotation rules, with in-memory fakes instead of a database. */
class AuthServiceTest {

    private final MutableClock clock = new MutableClock(Instant.parse("2026-01-01T00:00:00Z"));
    private final FakeUsers users = new FakeUsers();
    private final FakeRefreshTokens refreshTokens = new FakeRefreshTokens();
    private final java.util.List<UUID> prepared = new java.util.ArrayList<>();
    private final AuthService auth = new AuthService(
            users,
            refreshTokens,
            new FakeHasher(),
            (userId, now) -> new AccessTokenIssuer.AccessToken("access-" + userId, now.plusSeconds(900)),
            new DirectTransactions(),
            clock,
            Duration.ofDays(60),
            new AuthLimits(
                    new RateLimiter(new RateLimiter.Limit(3, Duration.ofMinutes(30)), clock, 100),
                    new RateLimiter(new RateLimiter.Limit(4, Duration.ofHours(1)), clock, 1)),
            userId -> prepared.add(userId));

    @Test
    void registerThenLogIn() {
        var registered = auth.register("Sam@example.com", "correct horse", "Sam");
        var loggedIn = auth.logIn("sam@EXAMPLE.com", "correct horse");
        assertThat(loggedIn.userId()).isEqualTo(registered.userId());
        assertThat(loggedIn.refreshToken()).isNotEqualTo(registered.refreshToken());
    }

    @Test
    void preparesEachNewAccountOnce() {
        var registered = auth.register("sam@example.com", "correct horse", "Sam");
        auth.logIn("sam@example.com", "correct horse");
        assertThatThrownBy(() -> auth.register("SAM@example.com", "other password", "Sam 2"))
                .isInstanceOf(EmailTakenException.class);
        assertThat(prepared).containsExactly(registered.userId());
    }

    @Test
    void duplicateEmailIgnoringCase() {
        auth.register("sam@example.com", "correct horse", "Sam");
        assertThatThrownBy(() -> auth.register("SAM@example.com", "other password", "Sam 2"))
                .isInstanceOf(EmailTakenException.class);
    }

    @Test
    void wrongPasswordOrUnknownEmailLookTheSame() {
        auth.register("sam@example.com", "correct horse", "Sam");
        assertThatThrownBy(() -> auth.logIn("sam@example.com", "wrong horse")).isInstanceOf(InvalidCredentialsException.class);
        assertThatThrownBy(() -> auth.logIn("nobody@example.com", "correct horse")).isInstanceOf(InvalidCredentialsException.class);
    }

    @Test
    void failedSignInsLockTheAccountForAWhileWhetherOrNotItExists() {
        auth.register("sam@example.com", "correct horse", "Sam");
        for (int i = 0; i < 3; i++) {
            assertThatThrownBy(() -> auth.logIn("Sam@Example.com ", "wrong horse")).isInstanceOf(InvalidCredentialsException.class);
            assertThatThrownBy(() -> auth.logIn("nobody@example.com", "wrong horse")).isInstanceOf(InvalidCredentialsException.class);
        }
        // Even the right password is refused now, so guessing can't continue.
        assertThatThrownBy(() -> auth.logIn("sam@example.com", "correct horse"))
                .isInstanceOf(TooManyAttemptsException.class)
                .hasMessage("Too many failed sign-ins for this account. Try again in 10 minutes.");
        assertThatThrownBy(() -> auth.logIn("nobody@example.com", "wrong horse")).isInstanceOf(TooManyAttemptsException.class);
        // One attempt refills every 10 minutes.
        clock.advance(Duration.ofMinutes(10));
        assertThat(auth.logIn("sam@example.com", "correct horse").userId()).isNotNull();
    }

    @Test
    void aSuccessfulSignInClearsEarlierFailures() {
        auth.register("sam@example.com", "correct horse", "Sam");
        for (int round = 0; round < 3; round++) {
            assertThatThrownBy(() -> auth.logIn("sam@example.com", "wrong horse")).isInstanceOf(InvalidCredentialsException.class);
            assertThatThrownBy(() -> auth.logIn("sam@example.com", "wrong horse")).isInstanceOf(InvalidCredentialsException.class);
            auth.logIn("sam@example.com", "correct horse");
        }
    }

    @Test
    void newAccountsAreCappedAcrossTheService() {
        for (int i = 0; i < 4; i++) {
            auth.register("user" + i + "@example.com", "correct horse", "User");
        }
        assertThatThrownBy(() -> auth.register("late@example.com", "correct horse", "Late"))
                .isInstanceOf(TooManyAttemptsException.class)
                .hasMessage("Too many new accounts right now. Try again in 15 minutes.");
        // Invalid forms are rejected first and don't count.
        assertThatThrownBy(() -> auth.register("not-an-email", "correct horse", "X"))
                .isInstanceOf(dev.ifenna.workouttracker.domain.common.InvalidInputException.class);
    }

    @Test
    void refreshRotatesTheToken() {
        var first = auth.register("sam@example.com", "correct horse", "Sam");
        var second = auth.refresh(first.refreshToken());
        assertThat(second.refreshToken()).isNotEqualTo(first.refreshToken());
        assertThat(auth.refresh(second.refreshToken()).userId()).isEqualTo(first.userId());
    }

    @Test
    void reusingARotatedTokenRevokesTheWholeLogin() {
        var first = auth.register("sam@example.com", "correct horse", "Sam");
        var second = auth.refresh(first.refreshToken());

        assertThatThrownBy(() -> auth.refresh(first.refreshToken())).isInstanceOf(InvalidCredentialsException.class);
        // The legitimate holder of the newer token is logged out too, because a copy exists.
        assertThatThrownBy(() -> auth.refresh(second.refreshToken())).isInstanceOf(InvalidCredentialsException.class);
    }

    @Test
    void reuseRevokesOnlyThatLogin() {
        var phone = auth.register("sam@example.com", "correct horse", "Sam");
        var laptop = auth.logIn("sam@example.com", "correct horse");
        auth.refresh(phone.refreshToken());
        assertThatThrownBy(() -> auth.refresh(phone.refreshToken())).isInstanceOf(InvalidCredentialsException.class);
        assertThat(auth.refresh(laptop.refreshToken()).userId()).isEqualTo(laptop.userId());
    }

    @Test
    void refreshTokensExpire() {
        var tokens = auth.register("sam@example.com", "correct horse", "Sam");
        clock.advance(Duration.ofDays(60));
        assertThatThrownBy(() -> auth.refresh(tokens.refreshToken())).isInstanceOf(InvalidCredentialsException.class);
    }

    @Test
    void logOutEndsOnlyThatLogin() {
        var phone = auth.register("sam@example.com", "correct horse", "Sam");
        var laptop = auth.logIn("sam@example.com", "correct horse");
        auth.logOut(phone.refreshToken());
        assertThatThrownBy(() -> auth.refresh(phone.refreshToken())).isInstanceOf(InvalidCredentialsException.class);
        assertThat(auth.refresh(laptop.refreshToken())).isNotNull();
    }

    @Test
    void garbageTokens() {
        assertThatThrownBy(() -> auth.refresh("not-a-token")).isInstanceOf(InvalidCredentialsException.class);
        assertThatThrownBy(() -> auth.refresh(null)).isInstanceOf(InvalidCredentialsException.class);
        auth.logOut("not-a-token");  // no error
    }

    // ---- fakes ----

    private static final class FakeUsers implements UserStore {
        private final Map<String, Credentials> byEmail = new HashMap<>();

        @Override
        public Optional<UUID> insert(String email, String passwordHash, String displayName) {
            String key = email.toLowerCase();
            if (byEmail.containsKey(key)) {
                return Optional.empty();
            }
            UUID id = UUID.randomUUID();
            byEmail.put(key, new Credentials(id, passwordHash));
            return Optional.of(id);
        }

        @Override
        public Optional<Credentials> findCredentials(String email) {
            return Optional.ofNullable(byEmail.get(email.toLowerCase()));
        }

        @Override
        public Optional<UserProfile> findProfile(UUID id) {
            return Optional.empty();
        }
    }

    private static final class FakeRefreshTokens implements RefreshTokenStore {
        private final Map<ByteBuffer, StoredToken> tokens = new HashMap<>();

        @Override
        public void insert(byte[] tokenHash, UUID userId, UUID familyId, Instant expiresAt) {
            tokens.put(ByteBuffer.wrap(tokenHash), new StoredToken(userId, familyId, expiresAt, null, null));
        }

        @Override
        public Optional<StoredToken> findAndLock(byte[] tokenHash) {
            return Optional.ofNullable(tokens.get(ByteBuffer.wrap(tokenHash)));
        }

        @Override
        public void markUsed(byte[] tokenHash, Instant at) {
            tokens.computeIfPresent(ByteBuffer.wrap(tokenHash),
                    (k, t) -> new StoredToken(t.userId(), t.familyId(), t.expiresAt(), at, t.revokedAt()));
        }

        @Override
        public void revokeFamily(UUID familyId, Instant at) {
            tokens.replaceAll((k, t) -> t.familyId().equals(familyId) && t.revokedAt() == null
                    ? new StoredToken(t.userId(), t.familyId(), t.expiresAt(), t.usedAt(), at)
                    : t);
        }
    }

    private static final class FakeHasher implements PasswordHasher {
        @Override
        public String hash(String password) {
            return "hashed:" + password;
        }

        @Override
        public boolean matches(String password, String hash) {
            return hash != null && hash.equals(hash(password));
        }
    }

    private static final class DirectTransactions implements TransactionRunner {
        @Override
        public <T> T inTransaction(Supplier<T> work) {
            return work.get();
        }
    }

    private static final class MutableClock extends Clock {
        private Instant now;

        MutableClock(Instant now) {
            this.now = now;
        }

        void advance(Duration duration) {
            now = now.plus(duration);
        }

        @Override
        public Instant instant() {
            return now;
        }

        @Override
        public java.time.ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(java.time.ZoneId zone) {
            return this;
        }
    }
}
