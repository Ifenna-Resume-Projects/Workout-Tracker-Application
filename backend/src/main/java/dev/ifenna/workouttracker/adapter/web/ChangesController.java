package dev.ifenna.workouttracker.adapter.web;

import dev.ifenna.workouttracker.adapter.json.SyncJson;
import dev.ifenna.workouttracker.application.sync.ChangeFeed;
import dev.ifenna.workouttracker.domain.common.InvalidInputException;
import dev.ifenna.workouttracker.domain.common.ValidationError;
import java.time.Clock;
import java.util.ArrayList;
import java.util.List;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;

/** GET /api/v1/sync/changes: pull sync. See docs/sync-protocol.md. */
@RestController
class ChangesController {

    static final String PATH = "/api/v1/sync/changes";

    private final ChangeFeed feed;
    private final SyncJson json;
    private final Clock clock;

    ChangesController(ChangeFeed feed, SyncJson json, Clock clock) {
        this.feed = feed;
        this.json = json;
        this.clock = clock;
    }

    @GetMapping(PATH)
    ResponseEntity<String> changes(
            @AuthenticationPrincipal Jwt jwt,
            @RequestParam(name = "cursor", defaultValue = "0") String cursorParam,
            @RequestParam(name = "limit", required = false) String limitParam) {
        List<ValidationError> errors = new ArrayList<>();
        long cursor = parse(cursorParam, "cursor", 0, Long.MAX_VALUE, errors);
        long limit = limitParam == null ? ChangeFeed.DEFAULT_LIMIT : parse(limitParam, "limit", 1, ChangeFeed.MAX_LIMIT, errors);
        if (!errors.isEmpty()) {
            throw new InvalidInputException(errors);
        }

        ChangeFeed.Page page = feed.after(CurrentUser.id(jwt), cursor, (int) limit);
        ObjectNode body = JsonNodeFactory.instance.objectNode();
        ArrayNode changes = body.putArray("changes");
        for (ChangeFeed.Change change : page.changes()) {
            ObjectNode item = changes.addObject()
                    .put("entity", change.type().wireName())
                    .put("change_seq", change.changeSeq());
            item.set("state", json.write(change.state()));
        }
        body.put("cursor", page.cursor());
        body.put("has_more", page.hasMore());
        body.put("server_time", clock.instant().toString());
        return ResponseEntity.ok()
                .contentType(MediaType.APPLICATION_JSON)
                .cacheControl(CacheControl.noStore())
                .body(json.toJson(body));
    }

    private static long parse(String value, String name, long min, long max, List<ValidationError> errors) {
        try {
            long parsed = Long.parseLong(value);
            if (parsed >= min && parsed <= max) {
                return parsed;
            }
        } catch (NumberFormatException e) {
            // reported below
        }
        errors.add(new ValidationError(name, max == Long.MAX_VALUE
                ? "must be a whole number, " + min + " or more"
                : "must be a whole number from " + min + " to " + max));
        return min;
    }
}
