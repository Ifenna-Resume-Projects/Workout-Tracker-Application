package dev.ifenna.workouttracker.adapter.web;

import static org.assertj.core.api.Assertions.assertThat;

import dev.ifenna.workouttracker.support.IntegrationTest;
import dev.ifenna.workouttracker.support.Json;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

/** GET /api/v1/catalog/exercises, and using built-ins through sync. */
class CatalogIT extends IntegrationTest {

    /** Fixed in V3__builtin_exercise_catalog.sql; clients may store it. */
    private static final String BARBELL_SQUAT = "a8b6ea65-52ad-52b5-88b4-9f015b284405";

    private String token;

    @BeforeEach
    void logIn() {
        var response = http().post("/api/v1/auth/register", Json.write(Map.of(
                "email", "catalog-" + UUID.randomUUID() + "@example.com", "password", "correct horse", "display_name", "Cat")));
        token = Json.parse(response.body()).get("access_token").asString();
    }

    @Test
    void listsTheBuiltInsByNameWithStableIds() {
        var response = http().header("Authorization", "Bearer " + token).get(CatalogController.PATH);
        assertThat(response.statusCode()).isEqualTo(200);
        assertThat(response.headers().firstValue("Cache-Control")).hasValueSatisfying(v -> assertThat(v).contains("private"));
        JsonNode exercises = Json.parse(response.body()).get("exercises");
        assertThat(exercises.size()).isGreaterThanOrEqualTo(60);

        // Compared as Java strings: byte order of the lowercased names, whatever the database locale.
        List<String> names = new ArrayList<>();
        exercises.values().forEach(e -> names.add(e.get("name").asString().toLowerCase(java.util.Locale.ROOT)));
        assertThat(names).isSorted();
        JsonNode squat = exercises.values().stream().filter(e -> e.get("name").asString().equals("Squat (Barbell)")).findFirst().orElseThrow();
        assertThat(squat.get("id").asString()).isEqualTo(BARBELL_SQUAT);
        assertThat(squat.get("exercise_type").asString()).isEqualTo("weight_reps");
        assertThat(squat.get("equipment").asString()).isEqualTo("barbell");
        assertThat(squat.get("primary_muscle").asString()).isEqualTo("quadriceps");
    }

    @Test
    void answers304WhenTheETagMatches() {
        var first = http().header("Authorization", "Bearer " + token).get(CatalogController.PATH);
        String etag = first.headers().firstValue("ETag").orElseThrow();
        var again = http().header("Authorization", "Bearer " + token).header("If-None-Match", etag).get(CatalogController.PATH);
        assertThat(again.statusCode()).isEqualTo(304);
        assertThat(again.body()).isEmpty();
        var stale = http().header("Authorization", "Bearer " + token).header("If-None-Match", "\"old\"").get(CatalogController.PATH);
        assertThat(stale.statusCode()).isEqualTo(200);
    }

    @Test
    void needsAToken() {
        assertThat(http().get(CatalogController.PATH).statusCode()).isEqualTo(401);
    }

    @Test
    void workoutsCanUseBuiltInsButCannotChangeThem() {
        Map<String, Object> set = new LinkedHashMap<>();
        set.put("id", UUID.randomUUID().toString());
        set.put("set_type", "normal");
        set.put("weight_kg", 100);
        set.put("reps", 5);
        set.put("duration_seconds", null);
        set.put("distance_m", null);
        set.put("rpe", null);
        Map<String, Object> entry = new LinkedHashMap<>();
        entry.put("exercise_id", BARBELL_SQUAT);
        entry.put("superset_group", null);
        entry.put("notes", "");
        entry.put("sets", List.of(set));
        Map<String, Object> workout = new LinkedHashMap<>();
        workout.put("name", "Legs");
        workout.put("notes", "");
        workout.put("routine_id", null);
        workout.put("performed_at", "2026-12-20T18:00:00Z");
        workout.put("ended_at", "2026-12-20T19:00:00Z");
        workout.put("time_zone", "UTC");
        workout.put("exercises", List.of(entry));
        Map<String, Object> rename = new LinkedHashMap<>();
        rename.put("name", "My squat");
        rename.put("exercise_type", "weight_reps");
        rename.put("equipment", "barbell");
        rename.put("primary_muscle", "quadriceps");

        JsonNode results = push(
                mutation("workout", "create", UUID.randomUUID().toString(), null, workout),
                mutation("exercise", "update", BARBELL_SQUAT, 1, rename));
        assertThat(results.get(0).get("status").asString()).isEqualTo("APPLIED");
        assertThat(results.get(1).get("status").asString()).isEqualTo("REJECTED");
        assertThat(results.get(1).get("error").get("code").asString()).isEqualTo("read_only");
    }

    private JsonNode push(Map<?, ?>... mutations) {
        var response = http().header("Authorization", "Bearer " + token).header("Idempotency-Key", UUID.randomUUID().toString())
                .post(SyncController.PATH, Json.write(Map.of("client_id", UUID.randomUUID().toString(), "mutations", List.of(mutations))));
        assertThat(response.statusCode()).as(response.body()).isEqualTo(200);
        return Json.parse(response.body()).get("results");
    }

    private static Map<String, Object> mutation(String entity, String op, String id, Integer base, Object payload) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("mutation_id", UUID.randomUUID().toString());
        m.put("entity", entity);
        m.put("op", op);
        m.put("entity_id", id);
        m.put("base_version", base);
        m.put("client_created_at", "2026-12-20T19:00:00Z");
        m.put("payload", payload);
        return m;
    }
}
