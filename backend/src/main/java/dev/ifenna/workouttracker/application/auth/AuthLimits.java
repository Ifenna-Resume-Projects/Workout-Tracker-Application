package dev.ifenna.workouttracker.application.auth;

import dev.ifenna.workouttracker.application.common.RateLimiter;

/**
 * Limits the service applies itself, because they don't depend on who is asking: failed
 * sign-ins per account (stops guessing one account's password from many addresses) and new
 * accounts across the whole service (caps sign-up spam even when addresses are spoofed).
 * Per-address limits live at the HTTP edge.
 */
public record AuthLimits(RateLimiter failedLogInsPerEmail, RateLimiter registrations) {}
