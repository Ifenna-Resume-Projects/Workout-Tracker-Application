package dev.ifenna.workouttracker.adapter.web;

import dev.ifenna.workouttracker.adapter.json.SyncJson;
import dev.ifenna.workouttracker.application.sync.ExerciseCatalog;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.util.HexFormat;
import java.util.List;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;

/** GET /api/v1/catalog/exercises: the built-in exercises, with an ETag for revalidation. */
@RestController
class CatalogController {

    static final String PATH = "/api/v1/catalog/exercises";

    private record Encoded(String body, String etag) {}

    private final ExerciseCatalog catalog;
    private final SyncJson json;

    CatalogController(ExerciseCatalog catalog, SyncJson json) {
        this.catalog = catalog;
        this.json = json;
    }

    @GetMapping(PATH)
    ResponseEntity<String> exercises(@RequestHeader(name = "If-None-Match", required = false) String ifNoneMatch) {
        Encoded encoded = catalog.get(this::encode).derived();
        // Private: it needs a token. Revalidate after an hour, which costs a 304 and no body.
        CacheControl cache = CacheControl.maxAge(Duration.ofHours(1)).cachePrivate();
        if (ifNoneMatch != null && List.of(ifNoneMatch.split("\\s*,\\s*")).contains(encoded.etag())) {
            return ResponseEntity.status(HttpStatus.NOT_MODIFIED).eTag(encoded.etag()).cacheControl(cache).build();
        }
        return ResponseEntity.ok()
                .contentType(MediaType.APPLICATION_JSON)
                .eTag(encoded.etag())
                .cacheControl(cache)
                .body(encoded.body());
    }

    private Encoded encode(List<ExerciseCatalog.Entry> entries) {
        ObjectNode body = JsonNodeFactory.instance.objectNode();
        ArrayNode items = body.putArray("exercises");
        for (ExerciseCatalog.Entry entry : entries) {
            ObjectNode item = items.addObject().put("id", entry.id().toString());
            item.setAll(json.write(entry.data()));
        }
        String text = json.toJson(body);
        return new Encoded(text, "\"" + sha256(text).substring(0, 32) + "\"");
    }

    private static String sha256(String text) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
