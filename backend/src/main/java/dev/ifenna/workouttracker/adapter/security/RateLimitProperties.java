package dev.ifenna.workouttracker.adapter.security;

import dev.ifenna.workouttracker.application.common.RateLimiter.Limit;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * @param clientIpHeader header that carries the client's address, such as X-Forwarded-For.
 *     Empty means the socket's address, which is right only with no proxy in front.
 * @param trustedProxyHops how many entries at the right of that header were added by proxies
 *     you trust. The address used is the one just left of them. Entries further left are
 *     whatever the client sent and are never used. 1 for a single-value header.
 * @param signInPerAddress sign-ins and sign-ups from one address
 * @param refreshPerAddress token refreshes and sign-outs from one address
 * @param failedLogInsPerEmail failed sign-ins for one account, from anywhere
 * @param registrations new accounts across the whole service
 * @param maxTrackedKeys upper bound on buckets kept per limiter
 */
@ConfigurationProperties("app.rate-limit")
public record RateLimitProperties(
        String clientIpHeader,
        int trustedProxyHops,
        Limit signInPerAddress,
        Limit refreshPerAddress,
        Limit failedLogInsPerEmail,
        Limit registrations,
        int maxTrackedKeys) {

    public RateLimitProperties {
        clientIpHeader = clientIpHeader == null ? "" : clientIpHeader.strip();
        if (!clientIpHeader.isEmpty() && trustedProxyHops < 1) {
            throw new IllegalStateException("TRUSTED_PROXY_HOPS must be 1 or more when CLIENT_IP_HEADER is set");
        }
    }
}
