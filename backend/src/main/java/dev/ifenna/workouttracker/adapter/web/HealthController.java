package dev.ifenna.workouttracker.adapter.web;

import java.util.Map;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Liveness only. It deliberately doesn't touch the database, so clients can call it to wake
 * a sleeping server without also waking Neon.
 *
 * <p>Also at /healthz, the path Render's dashboard fills in for a service created by hand
 * rather than from render.yaml. Any other path needs a token, so a check there would get 401
 * and the deploy would time out.
 */
@RestController
class HealthController {

    @GetMapping({"/api/v1/health", "/healthz"})
    Map<String, String> health() {
        return Map.of("status", "ok");
    }
}
