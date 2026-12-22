package dev.ifenna.workouttracker.adapter.web;

import static org.assertj.core.api.Assertions.assertThat;

import dev.ifenna.workouttracker.support.IntegrationTest;
import dev.ifenna.workouttracker.support.Json;
import java.net.http.HttpResponse;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import tools.jackson.databind.JsonNode;

/** POST /api/v1/sync/mutations end to end, against Postgres. Mirrors docs/sync-protocol.md. */
class SyncIT extends IntegrationTest {

    @Autowired
    JdbcClient jdbc;

    private String token;
    private UUID userId;
    private final UUID clientId = UUID.randomUUID();

    @BeforeEach
    void logIn() {
        JsonNode tokens = register();
        token = tokens.get("access_token").asString();
        userId = UUID.fromString(tokens.get("user_id").asString());
    }

    // ------------------------------------------------------------------ happy path & idempotency

    @Test
    void createsAnExerciseAndAWorkoutInOneBatch() {
        UUID exercise = UUID.randomUUID();
        UUID workout = UUID.randomUUID();
        JsonNode results = pushOk(create("exercise", exercise, exercisePayload("Landmine press")),
                create("workout", workout, workoutPayload(exercise, "40", 8, "50", 5)));

        assertThat(statuses(results)).containsExactly("APPLIED", "APPLIED");
        assertThat(results.get(1).get("entity_version").asInt()).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM workout_sets s JOIN workouts w ON w.id = s.workout_id WHERE w.user_id = ?", userId)).isEqualTo(2);
        assertThat(count("SELECT change_seq FROM users WHERE id = ?", userId)).isEqualTo(2);
    }

    @Test
    void retryWithTheSameKeyReplaysTheResponse() {
        String key = UUID.randomUUID().toString();
        String body = body(create("exercise", UUID.randomUUID(), exercisePayload("Squat")));
        var first = push(key, body);
        var second = push(key, body);

        assertThat(second.statusCode()).isEqualTo(200);
        assertThat(Json.parse(second.body())).isEqualTo(Json.parse(first.body()));
        assertThat(second.headers().firstValue("Idempotent-Replayed")).hasValue("true");
        assertThat(first.headers().firstValue("Idempotent-Replayed")).isEmpty();
    }

    @Test
    void sameKeyWithADifferentBodyIsRefused() {
        String key = UUID.randomUUID().toString();
        push(key, body(create("exercise", UUID.randomUUID(), exercisePayload("Squat"))));
        var reused = push(key, body(create("exercise", UUID.randomUUID(), exercisePayload("Bench"))));
        assertThat(reused.statusCode()).isEqualTo(422);
    }

    @Test
    void aKeyStillInProgressAsksTheClientToWait() {
        String key = UUID.randomUUID().toString();
        String body = body(create("exercise", UUID.randomUUID(), exercisePayload("Squat")));
        jdbc.sql("""
                INSERT INTO idempotency_records (user_id, idempotency_key, request_hash, locked_until, expires_at)
                VALUES (?, ?, sha256(convert_to('POST /api/v1/sync/mutations' || chr(10) || ?, 'UTF8')), now() + interval '1 minute', now() + interval '1 day')""")
                .params(userId, key, body).update();
        var response = push(key, body);
        assertThat(response.statusCode()).isEqualTo(409);
        assertThat(response.headers().firstValue("Retry-After")).hasValue("2");

        // Once the lock lapses (the first request died), a retry takes the key over.
        jdbc.sql("UPDATE idempotency_records SET locked_until = now() - interval '1 second' WHERE user_id = ? AND idempotency_key = ?")
                .params(userId, key).update();
        assertThat(push(key, body).statusCode()).isEqualTo(200);
    }

    @Test
    void aMutationRetriedInANewBatchIsADuplicate() {
        Map<String, Object> mutation = create("exercise", UUID.randomUUID(), exercisePayload("Squat"));
        pushOk(mutation);
        JsonNode retry = pushOk(mutation, create("exercise", UUID.randomUUID(), exercisePayload("Bench")));
        assertThat(statuses(retry)).containsExactly("DUPLICATE", "APPLIED");
        assertThat(retry.get(0).get("entity_version").asInt()).isEqualTo(1);
    }

    @Test
    void aMutationIdReusedForOtherContentIsRejected() {
        Map<String, Object> original = create("exercise", UUID.randomUUID(), exercisePayload("Squat"));
        pushOk(original);
        Map<String, Object> changed = new LinkedHashMap<>(original);
        changed.put("payload", exercisePayload("Front squat"));
        JsonNode result = pushOk(changed).get(0);
        assertThat(result.get("status").asString()).isEqualTo("REJECTED");
        assertThat(result.get("error").get("code").asString()).isEqualTo("mutation_id_reused");
    }

    // ------------------------------------------------------------------ conflict rules

    @Test
    void staleUpdatesConflictAndCarryTheServerCopy() {
        UUID id = UUID.randomUUID();
        pushOk(create("exercise", id, exercisePayload("Squat")));
        assertThat(pushOk(update("exercise", id, 1, exercisePayload("Back squat"))).get(0).get("entity_version").asInt()).isEqualTo(2);

        JsonNode stale = pushOk(update("exercise", id, 1, exercisePayload("Low-bar squat"))).get(0);
        assertThat(stale.get("status").asString()).isEqualTo("CONFLICT");
        JsonNode conflict = stale.get("conflict");
        assertThat(conflict.get("reason").asString()).isEqualTo("version_mismatch");
        assertThat(conflict.get("server_version").asInt()).isEqualTo(2);
        assertThat(conflict.get("server_entity").get("data").get("name").asString()).isEqualTo("Back squat");

        // "Keep mine": resend against the server's version.
        assertThat(pushOk(update("exercise", id, 2, exercisePayload("Low-bar squat"))).get(0).get("entity_version").asInt()).isEqualTo(3);
    }

    @Test
    void twoDevicesRacingOnOneVersionCantBothWin() throws Exception {
        UUID id = createExercise("Squat");
        var pool = java.util.concurrent.Executors.newFixedThreadPool(8);
        try {
            List<java.util.concurrent.Future<JsonNode>> futures = new ArrayList<>();
            for (int i = 0; i < 8; i++) {
                String name = "Squat " + i;
                futures.add(pool.submit(() -> pushOk(update("exercise", id, 1, exercisePayload(name))).get(0)));
            }
            List<String> outcomes = new ArrayList<>();
            for (var future : futures) {
                outcomes.add(future.get().get("status").asString());
            }
            assertThat(outcomes).filteredOn("APPLIED"::equals).hasSize(1);
            assertThat(outcomes).filteredOn("CONFLICT"::equals).hasSize(7);
        } finally {
            pool.shutdown();
        }
        assertThat(count("SELECT version FROM exercises WHERE id = ?", id)).isEqualTo(2);
    }

    @Test
    void deletesTombstoneConvergeAndCanBeRestored() {
        UUID exercise = createExercise("Squat");
        UUID workout = UUID.randomUUID();
        pushOk(create("workout", workout, workoutPayload(exercise, "100", 5)));

        JsonNode deleted = pushOk(delete("workout", workout, 1)).get(0);
        assertThat(deleted.get("entity_version").asInt()).isEqualTo(2);
        assertThat(count("SELECT count(*) FROM workout_exercises WHERE workout_id = ?", workout)).isZero();

        // Deleting again, or deleting something that never existed, is already done.
        assertThat(statuses(pushOk(delete("workout", workout, 1), delete("workout", UUID.randomUUID(), 1))))
                .containsExactly("APPLIED", "APPLIED");

        // An offline edit of the old version conflicts with the deletion...
        JsonNode stale = pushOk(update("workout", workout, 1, workoutPayload(exercise, "105", 5))).get(0);
        assertThat(stale.get("conflict").get("reason").asString()).isEqualTo("deleted");
        assertThat(stale.get("conflict").get("server_entity").get("deleted").asBoolean()).isTrue();

        // ...and "Restore" resends it against the tombstone's version.
        JsonNode restored = pushOk(update("workout", workout, 2, workoutPayload(exercise, "105", 5))).get(0);
        assertThat(restored.get("entity_version").asInt()).isEqualTo(3);
        assertThat(count("SELECT count(*) FROM workouts WHERE id = ? AND deleted_at IS NULL", workout)).isEqualTo(1);
    }

    @Test
    void otherUsersDataLooksMissing() {
        UUID theirs = UUID.randomUUID();
        String myToken = token;
        token = register().get("access_token").asString();
        pushOk(create("exercise", theirs, exercisePayload("Their squat")));
        token = myToken;

        assertThat(pushOk(update("exercise", theirs, 1, exercisePayload("Mine now"))).get(0).get("conflict").get("reason").asString())
                .isEqualTo("not_found");
        JsonNode taken = pushOk(create("exercise", theirs, exercisePayload("Copy"))).get(0);
        assertThat(taken.get("error").get("code").asString()).isEqualTo("id_taken");
        assertThat(pushOk(create("workout", UUID.randomUUID(), workoutPayload(theirs, "100", 5))).get(0).get("conflict").get("reason").asString())
                .isEqualTo("missing_reference");
        assertThat(count("SELECT count(*) FROM exercises WHERE id = ? AND name = 'Their squat'", theirs)).isEqualTo(1);
    }

    @Test
    void builtInExercisesAreUsableButReadOnly() {
        UUID builtIn = UUID.randomUUID();
        jdbc.sql("INSERT INTO exercises (id, user_id, name, exercise_type, primary_muscle) VALUES (?, NULL, ?, 'weight_reps', 'chest')")
                .params(builtIn, "Built-in " + builtIn).update();

        assertThat(statuses(pushOk(create("workout", UUID.randomUUID(), workoutPayload(builtIn, "60", 10))))).containsExactly("APPLIED");
        JsonNode result = pushOk(update("exercise", builtIn, 1, exercisePayload("Renamed"))).get(0);
        assertThat(result.get("error").get("code").asString()).isEqualTo("read_only");
    }

    @Test
    void namesAreUniquePerUserIgnoringCase() {
        UUID first = createExercise("Squat");
        JsonNode result = pushOk(create("exercise", UUID.randomUUID(), exercisePayload("SQUAT"))).get(0);
        assertThat(result.get("conflict").get("reason").asString()).isEqualTo("duplicate_name");
        assertThat(result.get("conflict").get("server_entity").get("id").asString()).isEqualTo(first.toString());
    }

    @Test
    void referencesMustExist() {
        UUID ghost = UUID.randomUUID();
        JsonNode result = pushOk(create("workout", UUID.randomUUID(), workoutPayload(ghost, "100", 5))).get(0);
        assertThat(result.get("conflict").get("reason").asString()).isEqualTo("missing_reference");
        assertThat(result.get("conflict").get("missing_ids").get(0).asString()).isEqualTo(ghost.toString());
    }

    @Test
    void deletedExercisesStillCountForHistory() {
        UUID exercise = createExercise("Squat");
        pushOk(delete("exercise", exercise, 1));
        assertThat(statuses(pushOk(create("workout", UUID.randomUUID(), workoutPayload(exercise, "100", 5))))).containsExactly("APPLIED");
    }

    @Test
    void exerciseTypeIsFixedOnceUsed() {
        UUID exercise = createExercise("Squat");
        pushOk(create("workout", UUID.randomUUID(), workoutPayload(exercise, "100", 5)));
        Map<String, Object> payload = exercisePayload("Squat");
        payload.put("exercise_type", "reps_only");
        JsonNode result = pushOk(update("exercise", exercise, 1, payload)).get(0);
        assertThat(result.get("error").get("path").asString()).isEqualTo("/exercise_type");
    }

    // ------------------------------------------------------------------ validation

    @Test
    void invalidPayloadsAreRejectedWithoutBlockingTheBatch() {
        UUID exercise = createExercise("Squat");
        Map<String, Object> bad = workoutPayload(exercise, "100", null);  // weight_reps needs reps
        JsonNode results = pushOk(create("workout", UUID.randomUUID(), bad), create("exercise", UUID.randomUUID(), exercisePayload("Bench")));

        assertThat(statuses(results)).containsExactly("REJECTED", "APPLIED");
        JsonNode error = results.get(0).get("error");
        assertThat(error.get("code").asString()).isEqualTo("invalid_payload");
        assertThat(error.get("path").asString()).isEqualTo("/exercises/0/sets/0/reps");
    }

    @Test
    void setIdsCantBeBorrowedFromAnotherWorkout() {
        UUID exercise = createExercise("Squat");
        Map<String, Object> first = workoutPayload(exercise, "100", 5);
        pushOk(create("workout", UUID.randomUUID(), first));
        JsonNode result = pushOk(create("workout", UUID.randomUUID(), first)).get(0);  // same set ids
        assertThat(result.get("error").get("code").asString()).isEqualTo("id_taken");
        assertThat(result.get("error").get("path").asString()).isEqualTo("/exercises/0/sets/0/id");
    }

    @Test
    void badEnvelopesFailTheWholeRequest() {
        Map<String, Object> noVersion = update("exercise", UUID.randomUUID(), 1, exercisePayload("Squat"));
        noVersion.put("base_version", null);
        Map<String, Object> deleteWithPayload = delete("exercise", UUID.randomUUID(), 1);
        deleteWithPayload.put("payload", exercisePayload("Squat"));

        for (String body : List.of("{", "[]", "{\"client_id\": \"" + clientId + "\", \"mutations\": []}", body(noVersion), body(deleteWithPayload))) {
            assertThat(push(UUID.randomUUID().toString(), body).statusCode()).as(body).isEqualTo(400);
        }
        assertThat(count("SELECT count(*) FROM idempotency_records WHERE user_id = ?", userId)).isZero();
    }

    @Test
    void requestLimits() {
        String body = body(create("exercise", UUID.randomUUID(), exercisePayload("Squat")));
        assertThat(http().header("Authorization", "Bearer " + token).post(SyncController.PATH, body).statusCode())
                .as("no Idempotency-Key").isEqualTo(400);
        assertThat(push("short", body).statusCode()).isEqualTo(400);
        assertThat(http().header("Idempotency-Key", UUID.randomUUID().toString()).post(SyncController.PATH, body).statusCode())
                .as("no token").isEqualTo(401);

        List<Map<String, Object>> many = new ArrayList<>();
        for (int i = 0; i < 101; i++) {
            many.add(create("exercise", UUID.randomUUID(), exercisePayload("Exercise " + i)));
        }
        assertThat(push(UUID.randomUUID().toString(), body(many)).statusCode()).isEqualTo(413);
    }

    // ------------------------------------------------------------------ personal records

    @Test
    void personalRecordsFollowTheHistory() {
        UUID exercise = createExercise("Bench press");
        UUID light = UUID.randomUUID();
        UUID heavy = UUID.randomUUID();
        pushOk(create("workout", light, workoutPayload(exercise, "80", 8)),
                create("workout", heavy, workoutPayload(exercise, "100", 3)));
        assertThat(record(exercise, "heaviest_weight")).isEqualByComparingTo("100");
        assertThat(record(exercise, "best_set_volume")).isEqualByComparingTo("640");

        pushOk(delete("workout", heavy, 1));
        assertThat(record(exercise, "heaviest_weight")).isEqualByComparingTo("80");
    }

    // ------------------------------------------------------------------ pull: GET /api/v1/sync/changes

    @Test
    void pullReturnsEachChangedAggregateOnceInChangeOrderWithTombstones() {
        UUID exercise = UUID.randomUUID();
        UUID workout = UUID.randomUUID();
        Map<String, Object> edited = workoutPayload(exercise, "60", 5, "62.5", 3);
        pushOk(create("exercise", exercise, exercisePayload("Pull squat")), create("workout", workout, workoutPayload(exercise, "40", 8)));
        pushOk(update("workout", workout, 1, edited));
        pushOk(delete("exercise", exercise, 1));

        JsonNode page = pull("cursor=0");
        JsonNode changes = page.get("changes");
        assertThat(changes).hasSize(2);
        // Workout last written at change 3, exercise deleted at change 4.
        assertThat(changes.get(0).get("entity").asString()).isEqualTo("workout");
        assertThat(changes.get(0).get("change_seq").asLong()).isEqualTo(3);
        JsonNode workoutState = changes.get(0).get("state");
        assertThat(workoutState.get("id").asString()).isEqualTo(workout.toString());
        assertThat(workoutState.get("version").asInt()).isEqualTo(2);
        assertThat(workoutState.get("deleted").asBoolean()).isFalse();
        assertThat(workoutState.get("data")).isEqualTo(Json.parse(Json.write(edited)));

        JsonNode tombstone = changes.get(1);
        assertThat(tombstone.get("entity").asString()).isEqualTo("exercise");
        assertThat(tombstone.get("state").get("deleted").asBoolean()).isTrue();
        assertThat(tombstone.get("state").get("version").asInt()).isEqualTo(2);
        assertThat(tombstone.get("state").get("data").isNull()).isTrue();

        assertThat(page.get("cursor").asLong()).isEqualTo(4);
        assertThat(page.get("has_more").asBoolean()).isFalse();
        assertThat(pull("cursor=3").get("changes")).hasSize(1);
    }

    @Test
    void pullPagesThroughChangesAndKeepsTheCursorWhenNothingIsNew() {
        for (int i = 0; i < 5; i++) {
            createExercise("Paged " + i);
        }
        List<String> names = new ArrayList<>();
        long cursor = 0;
        List<Boolean> more = new ArrayList<>();
        for (int i = 0; i < 3; i++) {
            JsonNode page = pull("cursor=" + cursor + "&limit=2");
            page.get("changes").values().forEach(c -> names.add(c.get("state").get("data").get("name").asString()));
            cursor = page.get("cursor").asLong();
            more.add(page.get("has_more").asBoolean());
        }
        assertThat(names).containsExactly("Paged 0", "Paged 1", "Paged 2", "Paged 3", "Paged 4");
        assertThat(more).containsExactly(true, true, false);

        JsonNode empty = pull("cursor=" + cursor);
        assertThat(empty.get("changes")).isEmpty();
        assertThat(empty.get("cursor").asLong()).isEqualTo(cursor);
    }

    @Test
    void pullReturnsRoutinesAsPushed() {
        UUID exercise = createExercise("Routine row");
        UUID routine = UUID.randomUUID();
        Map<String, Object> planned = new LinkedHashMap<>();
        planned.put("set_type", "normal");
        planned.put("weight_kg", 50);
        planned.put("reps", 10);
        planned.put("duration_seconds", null);
        planned.put("distance_m", null);
        Map<String, Object> entry = new LinkedHashMap<>();
        entry.put("exercise_id", exercise.toString());
        entry.put("superset_group", 1);
        entry.put("rest_seconds", 90);
        entry.put("notes", "slow");
        entry.put("planned_sets", List.of(planned, planned));
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("name", "Pull day");
        payload.put("notes", "");
        payload.put("folder", "Back days");
        payload.put("exercises", List.of(entry));
        pushOk(create("routine", routine, payload));

        JsonNode changes = pull("cursor=1").get("changes");
        assertThat(changes).hasSize(1);
        assertThat(changes.get(0).get("entity").asString()).isEqualTo("routine");
        assertThat(changes.get(0).get("state").get("data")).isEqualTo(Json.parse(Json.write(payload)));
    }

    @Test
    void pullShowsOnlyTheUsersOwnAggregates() {
        createExercise("Mine");
        jdbc.sql("INSERT INTO exercises (id, user_id, name, exercise_type, primary_muscle) VALUES (?, NULL, ?, 'weight_reps', 'chest')")
                .params(UUID.randomUUID(), "Built-in " + UUID.randomUUID()).update();
        String mine = token;
        token = register().get("access_token").asString();
        createExercise("Someone else's");

        token = mine;
        JsonNode changes = pull("cursor=0").get("changes");
        assertThat(changes).hasSize(1);
        assertThat(changes.get(0).get("state").get("data").get("name").asString()).isEqualTo("Mine");
    }

    @Test
    void pullRejectsBadParametersAndMissingTokens() {
        for (String query : List.of("cursor=-1", "cursor=x", "limit=0", "limit=501", "limit=ten")) {
            var response = http().header("Authorization", "Bearer " + token).get(ChangesController.PATH + "?" + query);
            assertThat(response.statusCode()).as(query).isEqualTo(400);
        }
        assertThat(http().get(ChangesController.PATH).statusCode()).isEqualTo(401);
    }

    // ------------------------------------------------------------------ helpers

    private JsonNode register() {
        var response = http().post("/api/v1/auth/register", Json.write(Map.of(
                "email", "sync-" + UUID.randomUUID() + "@example.com", "password", "correct horse", "display_name", "Sam")));
        assertThat(response.statusCode()).isEqualTo(201);
        return Json.parse(response.body());
    }

    private UUID createExercise(String name) {
        UUID id = UUID.randomUUID();
        assertThat(statuses(pushOk(create("exercise", id, exercisePayload(name))))).containsExactly("APPLIED");
        return id;
    }

    private java.math.BigDecimal record(UUID exercise, String type) {
        return jdbc.sql("SELECT value FROM personal_records WHERE user_id = ? AND exercise_id = ? AND record_type = ?")
                .params(userId, exercise, type).query(java.math.BigDecimal.class).single();
    }

    private long count(String sql, Object param) {
        return jdbc.sql(sql).param(param).query(Long.class).single();
    }

    @SafeVarargs
    private JsonNode pushOk(Map<String, Object>... mutations) {
        var response = push(UUID.randomUUID().toString(), body(mutations));
        assertThat(response.statusCode()).as(response.body()).isEqualTo(200);
        JsonNode results = Json.parse(response.body()).get("results");
        assertThat(results).hasSize(mutations.length);
        return results;
    }

    private JsonNode pull(String query) {
        var response = http().header("Authorization", "Bearer " + token).get(ChangesController.PATH + "?" + query);
        assertThat(response.statusCode()).as(response.body()).isEqualTo(200);
        assertThat(response.headers().firstValue("Cache-Control")).hasValueSatisfying(v -> assertThat(v).contains("no-store"));
        return Json.parse(response.body());
    }

    private HttpResponse<String> push(String key, String body) {
        return http().header("Authorization", "Bearer " + token).header("Idempotency-Key", key).post(SyncController.PATH, body);
    }

    @SafeVarargs
    private String body(Map<String, Object>... mutations) {
        return body(Arrays.asList(mutations));
    }

    private String body(List<Map<String, Object>> mutations) {
        return Json.write(Map.of("client_id", clientId.toString(), "mutations", mutations));
    }

    private static List<String> statuses(JsonNode results) {
        List<String> statuses = new ArrayList<>();
        results.values().forEach(r -> statuses.add(r.get("status").asString()));
        return statuses;
    }

    private static Map<String, Object> mutation(String entity, String op, UUID id, Integer base, Object payload) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("mutation_id", UUID.randomUUID().toString());
        m.put("entity", entity);
        m.put("op", op);
        m.put("entity_id", id.toString());
        m.put("base_version", base);
        m.put("client_created_at", "2026-12-20T19:00:00Z");
        m.put("payload", payload);
        return m;
    }

    private static Map<String, Object> create(String entity, UUID id, Object payload) {
        return mutation(entity, "create", id, null, payload);
    }

    private static Map<String, Object> update(String entity, UUID id, int base, Object payload) {
        return mutation(entity, "update", id, base, payload);
    }

    private static Map<String, Object> delete(String entity, UUID id, int base) {
        return mutation(entity, "delete", id, base, null);
    }

    private static Map<String, Object> exercisePayload(String name) {
        Map<String, Object> p = new LinkedHashMap<>();
        p.put("name", name);
        p.put("exercise_type", "weight_reps");
        p.put("equipment", "barbell");
        p.put("primary_muscle", "quadriceps");
        return p;
    }

    /** A workout with one exercise and a set per (weight, reps) pair. */
    private static Map<String, Object> workoutPayload(UUID exercise, Object... weightReps) {
        List<Map<String, Object>> sets = new ArrayList<>();
        for (int i = 0; i < weightReps.length; i += 2) {
            Map<String, Object> set = new LinkedHashMap<>();
            set.put("id", UUID.randomUUID().toString());
            set.put("set_type", "normal");
            set.put("weight_kg", new java.math.BigDecimal((String) weightReps[i]));
            set.put("reps", weightReps[i + 1]);
            set.put("duration_seconds", null);
            set.put("distance_m", null);
            set.put("rpe", null);
            sets.add(set);
        }
        Map<String, Object> exerciseEntry = new LinkedHashMap<>();
        exerciseEntry.put("exercise_id", exercise.toString());
        exerciseEntry.put("superset_group", null);
        exerciseEntry.put("notes", "");
        exerciseEntry.put("sets", sets);
        Map<String, Object> p = new LinkedHashMap<>();
        p.put("name", "Workout");
        p.put("notes", "");
        p.put("routine_id", null);
        p.put("performed_at", "2026-12-20T18:00:00Z");
        p.put("ended_at", "2026-12-20T19:00:00Z");
        p.put("time_zone", "Europe/London");
        p.put("exercises", List.of(exerciseEntry));
        return p;
    }
}
