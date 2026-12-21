package dev.ifenna.workouttracker.application.common;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.Optional;
import org.junit.jupiter.api.Test;

class RateLimiterTest {

    private final TestClock clock = new TestClock();

    @Test
    void allowsABurstThenRefillsSteadily() {
        var limiter = new RateLimiter(new RateLimiter.Limit(3, Duration.ofMinutes(3)), clock, 10);
        assertThat(limiter.tryAcquire("a")).isEmpty();
        assertThat(limiter.tryAcquire("a")).isEmpty();
        assertThat(limiter.tryAcquire("a")).isEmpty();
        assertThat(limiter.tryAcquire("a")).contains(Duration.ofSeconds(60));
        // Refusals don't use anything up.
        clock.advance(Duration.ofSeconds(59));
        assertThat(limiter.tryAcquire("a")).contains(Duration.ofSeconds(1));
        clock.advance(Duration.ofSeconds(1));
        assertThat(limiter.tryAcquire("a")).isEmpty();
        assertThat(limiter.tryAcquire("a")).isPresent();
        // Other keys have their own bucket.
        assertThat(limiter.tryAcquire("b")).isEmpty();
    }

    @Test
    void checkDoesNotTakeAndRecordNeverGoesBelowZero() {
        var limiter = new RateLimiter(new RateLimiter.Limit(2, Duration.ofMinutes(2)), clock, 10);
        assertThat(limiter.check("a")).isEmpty();
        limiter.record("a");
        limiter.record("a");
        limiter.record("a");
        limiter.record("a");
        assertThat(limiter.check("a")).contains(Duration.ofSeconds(60));
        clock.advance(Duration.ofMinutes(1));
        assertThat(limiter.check("a")).isEmpty();
        limiter.reset("a");
        assertThat(limiter.tryAcquire("a")).isEmpty();
        assertThat(limiter.tryAcquire("a")).isEmpty();
    }

    @Test
    void staysWithinItsKeyBoundDroppingFullBucketsFirst() {
        var limiter = new RateLimiter(new RateLimiter.Limit(1, Duration.ofMinutes(1)), clock, 2);
        assertThat(limiter.tryAcquire("a")).isEmpty();
        assertThat(limiter.tryAcquire("b")).isEmpty();
        // Full of live buckets: a new key is let through untracked rather than refused.
        assertThat(limiter.tryAcquire("c")).isEmpty();
        assertThat(limiter.tryAcquire("c")).isEmpty();
        assertThat(limiter.trackedKeys()).isEqualTo(2);
        // Known keys are still limited.
        assertThat(limiter.tryAcquire("a")).isPresent();
        // Once a and b have refilled, they're dropped to make room.
        clock.advance(Duration.ofMinutes(1));
        assertThat(limiter.tryAcquire("c")).isEmpty();
        assertThat(limiter.tryAcquire("c")).isEqualTo(Optional.of(Duration.ofSeconds(60)));
        assertThat(limiter.trackedKeys()).isEqualTo(1);
    }

    private static final class TestClock extends Clock {
        private Instant now = Instant.parse("2026-01-01T00:00:00Z");

        void advance(Duration d) {
            now = now.plus(d);
        }

        @Override
        public Instant instant() {
            return now;
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }
    }
}
