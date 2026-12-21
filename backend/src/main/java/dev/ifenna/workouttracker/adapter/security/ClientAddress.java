package dev.ifenna.workouttracker.adapter.security;

import jakarta.servlet.http.HttpServletRequest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/** The client's address, read from a proxy header only as far as the proxies are trusted. */
final class ClientAddress {

    private final String header;
    private final int trustedHops;

    ClientAddress(String header, int trustedHops) {
        this.header = header;
        this.trustedHops = trustedHops;
    }

    String of(HttpServletRequest request) {
        if (header.isEmpty()) {
            return request.getRemoteAddr();
        }
        List<String> entries = new ArrayList<>();
        for (String value : Collections.list(request.getHeaders(header))) {
            for (String part : value.split(",")) {
                if (!part.isBlank()) {
                    entries.add(part.strip());
                }
            }
        }
        // Fewer entries than trusted hops means the request didn't come through the proxies
        // (or they're configured wrong). The socket address is the only thing left to go on.
        return entries.size() < trustedHops ? request.getRemoteAddr() : entries.get(entries.size() - trustedHops);
    }
}
