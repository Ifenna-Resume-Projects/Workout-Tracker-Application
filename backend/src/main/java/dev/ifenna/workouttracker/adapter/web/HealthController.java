package dev.ifenna.workouttracker.adapter.web;

import java.util.Map;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Liveness only. It deliberately doesn't touch the database, so clients can call it to wake
 * a sleeping server without also waking Neon.
 */
@RestController
class HealthController {

    @GetMapping("/api/v1/health")
    Map<String, String> health() {
        return Map.of("status", "ok");
    }
}
