package dev.ifenna.workouttracker.adapter.web;

import dev.ifenna.workouttracker.adapter.json.JsonReader;
import dev.ifenna.workouttracker.adapter.json.SyncJson;
import dev.ifenna.workouttracker.application.sync.Mutation;
import dev.ifenna.workouttracker.domain.common.InvalidInputException;
import dev.ifenna.workouttracker.domain.common.ValidationError;
import dev.ifenna.workouttracker.domain.sync.EntityType;
import dev.ifenna.workouttracker.domain.sync.Operation;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Turns a push request body into mutations. Envelope problems fail the whole request (a client
 * bug); payload problems are carried inside each mutation and reported as REJECTED.
 */
@Component
class SyncRequestParser {

    static final int MAX_MUTATIONS = 100;
    static final int MAX_BODY_BYTES = 1024 * 1024;

    private static final Set<String> REQUEST_FIELDS = Set.of("client_id", "mutations");
    private static final Set<String> MUTATION_FIELDS =
            Set.of("mutation_id", "entity", "op", "entity_id", "base_version", "client_created_at", "payload");

    private final JsonMapper mapper;
    private final SyncJson syncJson;

    SyncRequestParser(JsonMapper mapper, SyncJson syncJson) {
        this.mapper = mapper;
        this.syncJson = syncJson;
    }

    record PushRequest(UUID clientId, List<Mutation> mutations) {}

    static final class TooLargeException extends RuntimeException {
        private static final long serialVersionUID = 1L;

        TooLargeException(String message) {
            super(message);
        }
    }

    PushRequest parse(byte[] body) {
        if (body.length > MAX_BODY_BYTES) {
            throw new TooLargeException("The body must be at most 1 MiB. Split the batch.");
        }
        JsonNode root;
        try {
            root = mapper.readTree(body);
        } catch (JacksonException e) {
            throw new InvalidInputException(List.of(new ValidationError("/", "must be valid JSON")));
        }

        JsonReader r = new JsonReader();
        if (!r.isObject(root, "")) {
            throw new InvalidInputException(r.errors());
        }
        r.onlyFields(root, "", REQUEST_FIELDS);
        UUID clientId = r.uuid(root, "", "client_id", true);
        List<JsonNode> items = r.array(root, "", "mutations");
        if (items.size() > MAX_MUTATIONS) {
            throw new TooLargeException("A batch can have at most " + MAX_MUTATIONS + " mutations. Split it.");
        }
        if (r.ok() && items.isEmpty()) {
            r.error("/mutations", "must not be empty");
        }

        List<Mutation> mutations = new ArrayList<>(items.size());
        for (int i = 0; i < items.size(); i++) {
            Mutation mutation = mutation(r, items.get(i), "/mutations/" + i);
            if (mutation != null) {
                mutations.add(mutation);
            }
        }
        if (!r.ok()) {
            throw new InvalidInputException(r.errors());
        }
        return new PushRequest(clientId, mutations);
    }

    private Mutation mutation(JsonReader r, JsonNode node, String path) {
        if (!r.isObject(node, path)) {
            return null;
        }
        r.onlyFields(node, path, MUTATION_FIELDS);
        UUID mutationId = r.uuid(node, path, "mutation_id", true);
        EntityType entity = r.choice(node, path, "entity", EntityType.class);
        Operation op = r.choice(node, path, "op", Operation.class);
        UUID entityId = r.uuid(node, path, "entity_id", true);
        Integer baseVersion = r.integer(node, path, "base_version", false);
        if (node.has("client_created_at")) {
            r.instant(node, path, "client_created_at");  // checked, then ignored: never used to decide
        }
        JsonNode payload = node.get("payload");
        boolean hasPayload = payload != null && !payload.isNull();

        if (op == Operation.CREATE && baseVersion != null) {
            r.error(path + "/base_version", "must be null for create");
        }
        if (op != null && op != Operation.CREATE && (baseVersion == null || baseVersion < 1)) {
            r.error(path + "/base_version", "must be the version you edited, 1 or more");
        }
        if (op == Operation.DELETE && hasPayload) {
            r.error(path + "/payload", "must be null for delete");
        }
        if (op != null && op != Operation.DELETE && !hasPayload) {
            r.error(path + "/payload", "is required for " + op.wireName());
        }
        if (mutationId == null || entity == null || op == null || entityId == null || !r.ok()) {
            return null;
        }

        byte[] hash = syncJson.mutationHash(entity.wireName(), op.wireName(), entityId.toString(), node.get("base_version"), payload);
        Mutation.Payload parsed = op == Operation.DELETE ? new Mutation.Payload.None() : syncJson.parsePayload(entity, payload);
        return new Mutation(mutationId, entity, op, entityId, baseVersion, hash, parsed);
    }
}
