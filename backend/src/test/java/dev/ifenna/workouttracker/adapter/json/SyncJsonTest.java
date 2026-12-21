package dev.ifenna.workouttracker.adapter.json;

import static org.assertj.core.api.Assertions.assertThat;

import dev.ifenna.workouttracker.application.sync.Mutation;
import dev.ifenna.workouttracker.domain.common.ValidationError;
import dev.ifenna.workouttracker.domain.sync.EntityType;
import dev.ifenna.workouttracker.domain.workout.WorkoutData;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class SyncJsonTest {

    private final JsonMapper mapper = JsonMapper.builder().build();
    private final SyncJson json = new SyncJson(mapper);

    private static final String WORKOUT = """
            {"name": "Legs", "notes": "", "routine_id": null, "performed_at": "2026-12-20T18:00:00+01:00",
             "ended_at": "2026-12-20T19:00:00+01:00", "time_zone": "Europe/Paris",
             "exercises": [{"exercise_id": "4b0e7c2a-0d1f-4a8e-9c3b-5e6f7a8b9c01", "superset_group": null, "notes": "",
               "sets": [{"id": "7d9f1b3d-5f7a-4b9c-8e0a-2c4e6a8c0e03", "set_type": "normal", "weight_kg": 102.5,
                         "reps": 5, "duration_seconds": null, "distance_m": null, "rpe": 8}]}]}""";

    @Test
    void hashIgnoresKeyOrderAndWhitespace() {
        var a = mapper.readTree("{\"name\": \"Squat\", \"equipment\": \"barbell\"}");
        var b = mapper.readTree("{\"equipment\":\"barbell\",\"name\":\"Squat\"}");
        var c = mapper.readTree("{\"equipment\":\"barbell\",\"name\":\"Squat \"}");
        byte[] hashA = json.mutationHash("exercise", "create", "id", null, a);
        assertThat(json.mutationHash("exercise", "create", "id", null, b)).isEqualTo(hashA);
        assertThat(json.mutationHash("exercise", "create", "id", null, c)).isNotEqualTo(hashA);
        assertThat(json.mutationHash("exercise", "update", "id", mapper.readTree("1"), a)).isNotEqualTo(hashA);
    }

    @Test
    void parsesAndWritesTheSameShape() {
        var parsed = json.parsePayload(EntityType.WORKOUT, mapper.readTree(WORKOUT));
        assertThat(parsed).isInstanceOf(Mutation.Payload.Parsed.class);
        var data = (WorkoutData) ((Mutation.Payload.Parsed) parsed).data();
        assertThat(data.performedAt()).hasToString("2026-12-20T17:00:00Z");

        var written = json.write(data);
        assertThat(written.get("performed_at").stringValue()).isEqualTo("2026-12-20T17:00:00Z");
        assertThat(written.get("exercises").get(0).get("sets").get(0).get("weight_kg").toString()).isEqualTo("102.5");
        // A second round trip changes nothing.
        assertThat(json.write(((Mutation.Payload.Parsed) json.parsePayload(EntityType.WORKOUT, written)).data())).isEqualTo(written);
    }

    @Test
    void reportsEveryShapeProblemWithItsPath() {
        var payload = mapper.readTree("""
                {"name": 5, "notes": "", "performed_at": "yesterday", "ended_at": "2026-12-20T19:00:00Z",
                 "time_zone": "UTC", "colour": "red",
                 "exercises": [{"exercise_id": "not-a-uuid", "notes": "", "sets": [{"id": "7d9f1b3d-5f7a-4b9c-8e0a-2c4e6a8c0e03",
                   "set_type": "heavy", "reps": 5.5}]}]}""");
        var parsed = json.parsePayload(EntityType.WORKOUT, payload);
        assertThat(parsed).isInstanceOfSatisfying(Mutation.Payload.Invalid.class, invalid -> assertThat(invalid.errors())
                .extracting(ValidationError::path)
                .containsExactlyInAnyOrder("/colour", "/name", "/performed_at", "/exercises/0/exercise_id",
                        "/exercises/0/sets/0/set_type", "/exercises/0/sets/0/reps"));
    }
}
