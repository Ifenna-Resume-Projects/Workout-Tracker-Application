package dev.ifenna.workouttracker.adapter.json;

import dev.ifenna.workouttracker.application.sync.Mutation;
import dev.ifenna.workouttracker.domain.common.ValidationError;
import dev.ifenna.workouttracker.domain.exercise.Equipment;
import dev.ifenna.workouttracker.domain.exercise.ExerciseData;
import dev.ifenna.workouttracker.domain.exercise.ExerciseType;
import dev.ifenna.workouttracker.domain.exercise.Muscle;
import dev.ifenna.workouttracker.domain.routine.RoutineData;
import dev.ifenna.workouttracker.domain.routine.RoutineExercise;
import dev.ifenna.workouttracker.domain.sync.ConflictReason;
import dev.ifenna.workouttracker.domain.sync.EntityData;
import dev.ifenna.workouttracker.domain.sync.EntityState;
import dev.ifenna.workouttracker.domain.sync.EntityType;
import dev.ifenna.workouttracker.domain.sync.MutationResult;
import dev.ifenna.workouttracker.domain.sync.MutationStatus;
import dev.ifenna.workouttracker.domain.sync.RejectionCode;
import dev.ifenna.workouttracker.domain.common.WireName;
import dev.ifenna.workouttracker.domain.workout.SetType;
import dev.ifenna.workouttracker.domain.workout.SetValues;
import dev.ifenna.workouttracker.domain.workout.WorkoutData;
import dev.ifenna.workouttracker.domain.workout.WorkoutExercise;
import dev.ifenna.workouttracker.domain.workout.WorkoutSet;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;

/**
 * The JSON form of sync data: payloads in, entity states and results out. One class owns
 * the mapping, so the API and the ledger (which stores results as JSON) can't drift apart.
 * Field names and shapes follow docs/api/openapi.yaml.
 */
@Component
public class SyncJson {

    private static final JsonNodeFactory NODES = JsonNodeFactory.instance;
    private static final Set<String> EXERCISE_FIELDS = Set.of("name", "exercise_type", "equipment", "primary_muscle");
    private static final Set<String> ROUTINE_FIELDS = Set.of("name", "notes", "folder", "exercises");
    private static final Set<String> ROUTINE_EXERCISE_FIELDS =
            Set.of("exercise_id", "superset_group", "rest_seconds", "notes", "planned_sets");
    private static final Set<String> WORKOUT_FIELDS =
            Set.of("name", "notes", "routine_id", "performed_at", "ended_at", "time_zone", "exercises");
    private static final Set<String> WORKOUT_EXERCISE_FIELDS = Set.of("exercise_id", "superset_group", "notes", "sets");
    private static final Set<String> SET_FIELDS =
            Set.of("set_type", "weight_kg", "reps", "duration_seconds", "distance_m");
    private static final Set<String> WORKOUT_SET_FIELDS =
            Set.of("id", "set_type", "weight_kg", "reps", "duration_seconds", "distance_m", "rpe");

    private final JsonMapper mapper;

    public SyncJson(JsonMapper mapper) {
        this.mapper = mapper;
    }

    // ---------------------------------------------------------------- payloads in

    /** Parses a create or update payload, reporting shape problems as validation errors. */
    public Mutation.Payload parsePayload(EntityType entity, JsonNode payload) {
        JsonReader reader = new JsonReader();
        if (!reader.isObject(payload, "")) {
            return new Mutation.Payload.Invalid(reader.errors());
        }
        EntityData data = switch (entity) {
            case EXERCISE -> exercise(reader, payload);
            case ROUTINE -> routine(reader, payload);
            case WORKOUT -> workout(reader, payload);
        };
        return reader.ok() ? new Mutation.Payload.Parsed(data) : new Mutation.Payload.Invalid(reader.errors());
    }

    private ExerciseData exercise(JsonReader r, JsonNode p) {
        r.onlyFields(p, "", EXERCISE_FIELDS);
        return new ExerciseData(
                r.string(p, "", "name", true),
                r.choice(p, "", "exercise_type", ExerciseType.class),
                r.choice(p, "", "equipment", Equipment.class),
                r.choice(p, "", "primary_muscle", Muscle.class));
    }

    private RoutineData routine(JsonReader r, JsonNode p) {
        r.onlyFields(p, "", ROUTINE_FIELDS);
        List<RoutineExercise> exercises = new ArrayList<>();
        List<JsonNode> items = r.array(p, "", "exercises");
        for (int i = 0; i < items.size(); i++) {
            String path = "/exercises/" + i;
            JsonNode e = items.get(i);
            if (!r.isObject(e, path)) {
                continue;
            }
            r.onlyFields(e, path, ROUTINE_EXERCISE_FIELDS);
            List<SetValues> planned = new ArrayList<>();
            List<JsonNode> sets = r.array(e, path, "planned_sets");
            for (int s = 0; s < sets.size(); s++) {
                String setPath = path + "/planned_sets/" + s;
                if (r.isObject(sets.get(s), setPath)) {
                    r.onlyFields(sets.get(s), setPath, SET_FIELDS);
                    planned.add(setValues(r, sets.get(s), setPath));
                }
            }
            exercises.add(new RoutineExercise(
                    r.uuid(e, path, "exercise_id", true),
                    r.integer(e, path, "superset_group", false),
                    r.integer(e, path, "rest_seconds", false),
                    r.string(e, path, "notes", true),
                    planned));
        }
        // folder is optional: clients from before folders existed don't send it.
        return new RoutineData(r.string(p, "", "name", true), r.string(p, "", "notes", true), r.string(p, "", "folder", false), exercises);
    }

    private WorkoutData workout(JsonReader r, JsonNode p) {
        r.onlyFields(p, "", WORKOUT_FIELDS);
        List<WorkoutExercise> exercises = new ArrayList<>();
        List<JsonNode> items = r.array(p, "", "exercises");
        for (int i = 0; i < items.size(); i++) {
            String path = "/exercises/" + i;
            JsonNode e = items.get(i);
            if (!r.isObject(e, path)) {
                continue;
            }
            r.onlyFields(e, path, WORKOUT_EXERCISE_FIELDS);
            List<WorkoutSet> sets = new ArrayList<>();
            List<JsonNode> setNodes = r.array(e, path, "sets");
            for (int s = 0; s < setNodes.size(); s++) {
                String setPath = path + "/sets/" + s;
                JsonNode set = setNodes.get(s);
                if (r.isObject(set, setPath)) {
                    r.onlyFields(set, setPath, WORKOUT_SET_FIELDS);
                    sets.add(new WorkoutSet(r.uuid(set, setPath, "id", true), setValues(r, set, setPath), r.decimal(set, setPath, "rpe")));
                }
            }
            exercises.add(new WorkoutExercise(
                    r.uuid(e, path, "exercise_id", true),
                    r.integer(e, path, "superset_group", false),
                    r.string(e, path, "notes", true),
                    sets));
        }
        return new WorkoutData(
                r.string(p, "", "name", true),
                r.string(p, "", "notes", true),
                r.uuid(p, "", "routine_id", false),
                r.instant(p, "", "performed_at"),
                r.instant(p, "", "ended_at"),
                r.string(p, "", "time_zone", true),
                exercises);
    }

    private static SetValues setValues(JsonReader r, JsonNode set, String path) {
        return new SetValues(
                r.choice(set, path, "set_type", SetType.class),
                r.decimal(set, path, "weight_kg"),
                r.integer(set, path, "reps", false),
                r.integer(set, path, "duration_seconds", false),
                r.decimal(set, path, "distance_m"));
    }

    // ---------------------------------------------------------------- data out

    public ObjectNode write(EntityData data) {
        ObjectNode node = NODES.objectNode();
        switch (data) {
            case ExerciseData e -> node.put("name", e.name())
                    .put("exercise_type", e.exerciseType().wireName())
                    .put("equipment", e.equipment().wireName())
                    .put("primary_muscle", e.primaryMuscle().wireName());
            case RoutineData r -> {
                node.put("name", r.name()).put("notes", r.notes()).put("folder", r.folder());
                ArrayNode exercises = node.putArray("exercises");
                for (RoutineExercise e : r.exercises()) {
                    ObjectNode item = exercises.addObject()
                            .put("exercise_id", e.exerciseId().toString())
                            .put("superset_group", e.supersetGroup())
                            .put("rest_seconds", e.restSeconds())
                            .put("notes", e.notes());
                    item.set("planned_sets", plannedSets(e.plannedSets()));
                }
            }
            case WorkoutData w -> {
                node.put("name", w.name())
                        .put("notes", w.notes())
                        .put("routine_id", w.routineId() == null ? null : w.routineId().toString())
                        .put("performed_at", timestamp(w.performedAt()))
                        .put("ended_at", timestamp(w.endedAt()))
                        .put("time_zone", w.timeZone());
                ArrayNode exercises = node.putArray("exercises");
                for (WorkoutExercise e : w.exercises()) {
                    ObjectNode item = exercises.addObject()
                            .put("exercise_id", e.exerciseId().toString())
                            .put("superset_group", e.supersetGroup())
                            .put("notes", e.notes());
                    ArrayNode sets = item.putArray("sets");
                    for (WorkoutSet set : e.sets()) {
                        ObjectNode s = sets.addObject().put("id", set.id().toString());
                        writeValues(s, set.values());
                        s.put("rpe", plain(set.rpe()));
                    }
                }
            }
            default -> throw new IllegalArgumentException("unknown aggregate " + data.getClass());
        }
        return node;
    }

    public ArrayNode plannedSets(List<SetValues> sets) {
        ArrayNode array = NODES.arrayNode();
        sets.forEach(set -> writeValues(array.addObject(), set));
        return array;
    }

    /** Planned sets as stored in routine_exercises.planned_sets. */
    public List<SetValues> readPlannedSets(String json) {
        JsonReader reader = new JsonReader();
        List<SetValues> sets = new ArrayList<>();
        for (JsonNode node : mapper.readTree(json).values()) {
            sets.add(setValues(reader, node, ""));
        }
        if (!reader.ok()) {
            throw new IllegalStateException("stored planned_sets are invalid: " + reader.errors());
        }
        return sets;
    }

    private static void writeValues(ObjectNode node, SetValues values) {
        node.put("set_type", values.setType().wireName())
                .put("weight_kg", plain(values.weightKg()))
                .put("reps", values.reps())
                .put("duration_seconds", values.durationSeconds())
                .put("distance_m", plain(values.distanceM()));
    }

    // ---------------------------------------------------------------- results

    public ObjectNode write(MutationResult result) {
        ObjectNode node = NODES.objectNode()
                .put("mutation_id", result.mutationId().toString())
                .put("status", result.status().name());
        if (result.status() == MutationStatus.APPLIED || result.status() == MutationStatus.DUPLICATE) {
            if (result.entityVersion() != null) {
                node.put("entity_version", result.entityVersion());
            }
        }
        if (result.conflict() != null) {
            var c = result.conflict();
            ObjectNode conflict = node.putObject("conflict")
                    .put("reason", c.reason().wireName())
                    .put("server_version", c.serverVersion());
            conflict.set("server_entity", c.serverEntity() == null ? NODES.nullNode() : write(c.serverEntity()));
            if (!c.missingIds().isEmpty()) {
                ArrayNode missing = conflict.putArray("missing_ids");
                c.missingIds().forEach(id -> missing.add(id.toString()));
            }
        }
        if (result.error() != null) {
            node.putObject("error")
                    .put("code", result.error().code().wireName())
                    .put("message", result.error().message())
                    .put("path", result.error().path());
        }
        return node;
    }

    public ObjectNode write(EntityState state) {
        ObjectNode node = NODES.objectNode()
                .put("id", state.id().toString())
                .put("version", state.version())
                .put("deleted", state.deleted())
                .put("updated_at", timestamp(state.updatedAt()));
        node.set("data", state.data() == null ? NODES.nullNode() : write(state.data()));
        return node;
    }

    /** Reads a result stored by the ledger. */
    public MutationResult readResult(String json, EntityType entity) {
        JsonNode node = mapper.readTree(json);
        UUID mutationId = UUID.fromString(node.get("mutation_id").stringValue());
        MutationStatus status = MutationStatus.valueOf(node.get("status").stringValue());
        Integer version = node.hasNonNull("entity_version") ? node.get("entity_version").intValue() : null;

        MutationResult.Conflict conflict = null;
        if (node.hasNonNull("conflict")) {
            JsonNode c = node.get("conflict");
            EntityState state = null;
            if (c.hasNonNull("server_entity")) {
                JsonNode s = c.get("server_entity");
                EntityData data = null;
                if (s.hasNonNull("data")) {
                    // A conflict over duplicate_name always carries an exercise.
                    EntityType type = ConflictReason.DUPLICATE_NAME.wireName().equals(c.get("reason").stringValue())
                            ? EntityType.EXERCISE : entity;
                    data = ((Mutation.Payload.Parsed) parsePayload(type, s.get("data"))).data();
                }
                state = new EntityState(UUID.fromString(s.get("id").stringValue()), s.get("version").intValue(),
                        s.get("deleted").booleanValue(), Instant.parse(s.get("updated_at").stringValue()), data);
            }
            List<UUID> missing = new ArrayList<>();
            if (c.hasNonNull("missing_ids")) {
                c.get("missing_ids").values().forEach(id -> missing.add(UUID.fromString(id.stringValue())));
            }
            conflict = new MutationResult.Conflict(
                    WireName.parse(ConflictReason.class, c.get("reason").stringValue()).orElseThrow(),
                    c.hasNonNull("server_version") ? c.get("server_version").intValue() : null,
                    state,
                    missing);
        }

        MutationResult.Rejection error = null;
        if (node.hasNonNull("error")) {
            JsonNode e = node.get("error");
            error = new MutationResult.Rejection(
                    WireName.parse(RejectionCode.class, e.get("code").stringValue()).orElseThrow(),
                    e.get("message").stringValue(),
                    e.hasNonNull("path") ? e.get("path").stringValue() : null);
        }
        return new MutationResult(mutationId, status, version, conflict, error);
    }

    public String toJson(JsonNode node) {
        return mapper.writeValueAsString(node);
    }

    // ---------------------------------------------------------------- hashing

    /**
     * SHA-256 of the mutation's meaningful content in a canonical form: object keys sorted, so
     * a client that re-serializes the same mutation gets the same hash. client_created_at is
     * informational and left out.
     */
    public byte[] mutationHash(String entity, String op, String entityId, JsonNode baseVersion, JsonNode payload) {
        StringBuilder text = new StringBuilder()
                .append(entity).append('\n').append(op).append('\n').append(entityId).append('\n')
                .append(baseVersion == null ? "null" : baseVersion.toString()).append('\n');
        canonical(payload, text);
        try {
            return MessageDigest.getInstance("SHA-256").digest(text.toString().getBytes(StandardCharsets.UTF_8));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    static void canonical(JsonNode node, StringBuilder out) {
        if (node == null || node.isNull() || node.isMissingNode()) {
            out.append("null");
        } else if (node.isObject()) {
            out.append('{');
            boolean first = true;
            for (String name : new TreeSet<>(node.propertyNames())) {
                if (!first) {
                    out.append(',');
                }
                first = false;
                out.append(NODES.stringNode(name)).append(':');
                canonical(node.get(name), out);
            }
            out.append('}');
        } else if (node.isArray()) {
            out.append('[');
            boolean first = true;
            for (JsonNode item : node.values()) {
                if (!first) {
                    out.append(',');
                }
                first = false;
                canonical(item, out);
            }
            out.append(']');
        } else {
            out.append(node);
        }
    }

    private static String timestamp(Instant instant) {
        return instant == null ? null : instant.toString();  // always has seconds, unlike OffsetDateTime
    }

    /** A decimal written as a JSON number without exponent or trailing zeros: 102.5, not 1.025E+2. */
    private static BigDecimal plain(BigDecimal value) {
        if (value == null) {
            return null;
        }
        BigDecimal stripped = value.stripTrailingZeros();
        return stripped.scale() < 0 ? stripped.setScale(0) : stripped;
    }
}
