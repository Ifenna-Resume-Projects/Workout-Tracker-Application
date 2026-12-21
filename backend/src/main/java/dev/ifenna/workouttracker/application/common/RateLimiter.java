package dev.ifenna.workouttracker.application.common;

import java.time.Clock;
import java.time.Duration;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Token buckets kept in memory, one per key. A bucket holds up to {@code capacity} tokens and
 * refills at {@code capacity} per {@code period}, so a key gets a burst of {@code capacity}
 * and then a steady {@code capacity / period}.
 *
 * <p>In memory is enough for one instance, which is what the free hosting runs. Several
 * instances would each allow the full rate; they would need a shared store.
 *
 * <p>Memory is bounded by {@code maxKeys}. When the table is full, buckets that have refilled
 * completely are dropped, since they carry no state. If it is still full, a new key is allowed
 * without being tracked (fail open). This limiter is one layer of several; the alternative,
 * refusing everyone once an attacker fills the table, would turn it into an outage switch.
 */
public final class RateLimiter {

    public record Limit(int capacity, Duration period) {
        public Limit {
            if (capacity < 1 || period == null || period.isNegative() || period.isZero()) {
                throw new IllegalArgumentException("A limit needs a capacity of 1 or more and a positive period");
            }
        }
    }

    private record Bucket(double tokens, long atMillis) {}

    private final Limit limit;
    private final Clock clock;
    private final int maxKeys;
    private final double perMilli;
    private final ConcurrentHashMap<String, Bucket> buckets = new ConcurrentHashMap<>();
    private final AtomicLong lastSweep = new AtomicLong(0);

    public RateLimiter(Limit limit, Clock clock, int maxKeys) {
        this.limit = limit;
        this.clock = clock;
        this.maxKeys = maxKeys;
        this.perMilli = (double) limit.capacity() / limit.period().toMillis();
    }

    /** Takes a token if there is one. Empty when allowed, otherwise how long until one is free. */
    public Optional<Duration> tryAcquire(String key) {
        if (!roomFor(key)) {
            return Optional.empty();
        }
        long now = clock.millis();
        double[] before = new double[1];
        buckets.compute(key, (k, bucket) -> {
            double tokens = available(bucket, now);
            before[0] = tokens;
            return new Bucket(tokens >= 1 ? tokens - 1 : tokens, now);
        });
        return before[0] >= 1 ? Optional.empty() : Optional.of(waitFor(before[0]));
    }

    /** Whether a token is available, without taking it. */
    public Optional<Duration> check(String key) {
        Bucket bucket = buckets.get(key);
        double tokens = available(bucket, clock.millis());
        return tokens >= 1 ? Optional.empty() : Optional.of(waitFor(tokens));
    }

    /** Takes a token whether or not one is available; the bucket doesn't go below zero. */
    public void record(String key) {
        if (!roomFor(key)) {
            return;
        }
        long now = clock.millis();
        buckets.compute(key, (k, bucket) -> new Bucket(Math.max(0, available(bucket, now) - 1), now));
    }

    public void reset(String key) {
        buckets.remove(key);
    }

    int trackedKeys() {
        return buckets.size();
    }

    private double available(Bucket bucket, long now) {
        if (bucket == null) {
            return limit.capacity();
        }
        return Math.min(limit.capacity(), bucket.tokens() + Math.max(0, now - bucket.atMillis()) * perMilli);
    }

    private Duration waitFor(double tokens) {
        // Rounded to whole milliseconds first: 1 / (4 per hour) is 900000.0000001 ms, not 900001.
        long millis = (long) Math.ceil(Math.round((1 - tokens) / perMilli * 1000) / 1000.0);
        return Duration.ofSeconds(Math.max(1, (millis + 999) / 1000));
    }

    /** False when the table is full of live buckets and this key isn't one of them. */
    private boolean roomFor(String key) {
        if (buckets.size() < maxKeys || buckets.containsKey(key)) {
            return true;
        }
        long now = clock.millis();
        long last = lastSweep.get();
        // Sweep at most once a second, so a flood of new keys doesn't make every call O(n).
        if (now - last >= 1000 && lastSweep.compareAndSet(last, now)) {
            buckets.entrySet().removeIf(entry -> available(entry.getValue(), now) >= limit.capacity());
        }
        return buckets.size() < maxKeys;
    }
}
