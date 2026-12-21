package dev.ifenna.workouttracker.adapter.web;

import dev.ifenna.workouttracker.adapter.json.SyncJson;
import dev.ifenna.workouttracker.application.sync.IdempotentRequests;
import dev.ifenna.workouttracker.application.sync.SyncService;
import dev.ifenna.workouttracker.domain.common.InvalidInputException;
import dev.ifenna.workouttracker.domain.common.ValidationError;
import dev.ifenna.workouttracker.domain.sync.MutationResult;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.util.List;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;

/** POST /api/v1/sync/mutations. The rules are in docs/sync-protocol.md. */
@RestController
class SyncController {

    static final String PATH = "/api/v1/sync/mutations";
    private static final Pattern KEY = Pattern.compile("^[!-~]{8,255}$");

    private final SyncRequestParser parser;
    private final SyncService sync;
    private final IdempotentRequests idempotency;
    private final SyncJson json;
    private final Clock clock;

    SyncController(SyncRequestParser parser, SyncService sync, IdempotentRequests idempotency, SyncJson json, Clock clock) {
        this.parser = parser;
        this.sync = sync;
        this.idempotency = idempotency;
        this.json = json;
        this.clock = clock;
    }

    @PostMapping(path = PATH, consumes = MediaType.APPLICATION_JSON_VALUE)
    ResponseEntity<String> push(
            @AuthenticationPrincipal Jwt jwt,
            @RequestHeader("Idempotency-Key") String key,
            @RequestBody byte[] body) {
        if (!KEY.matcher(key).matches()) {
            throw new InvalidInputException(List.of(new ValidationError(
                    "Idempotency-Key", "must be 8 to 255 printable ASCII characters; a UUID is recommended")));
        }
        UUID userId = CurrentUser.id(jwt);
        // Parse before claiming the key, so a malformed request never occupies it.
        SyncRequestParser.PushRequest request = parser.parse(body);

        IdempotentRequests.Outcome outcome = idempotency.execute(userId, key, requestHash(body), () -> {
            List<MutationResult> results = sync.push(userId, request.clientId(), request.mutations());
            ObjectNode response = JsonNodeFactory.instance.objectNode();
            ArrayNode items = response.putArray("results");
            results.forEach(result -> items.add(json.write(result)));
            response.put("server_time", clock.instant().toString());
            return new IdempotentRequests.Response(200, json.toJson(response));
        });

        var builder = ResponseEntity.status(outcome.response().status())
                .contentType(MediaType.APPLICATION_JSON)
                .header("Idempotency-Key", key);
        if (outcome.replayed()) {
            builder.header("Idempotent-Replayed", "true");
        }
        return builder.body(outcome.response().body());
    }

    private static byte[] requestHash(byte[] body) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            digest.update(("POST " + PATH + "\n").getBytes(StandardCharsets.UTF_8));
            return digest.digest(body);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
