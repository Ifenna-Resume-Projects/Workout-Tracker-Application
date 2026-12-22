package dev.ifenna.workouttracker.adapter.web;

import static org.assertj.core.api.Assertions.assertThat;

import dev.ifenna.workouttracker.domain.routine.StarterRoutines;
import dev.ifenna.workouttracker.support.IntegrationTest;
import dev.ifenna.workouttracker.support.Json;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.TestPropertySource;
import tools.jackson.databind.JsonNode;

@TestPropertySource(properties = "app.starter-routines=true")
class StarterRoutinesIT extends IntegrationTest {

    @Autowired
    JdbcClient jdbc;

    @Test
    void starterRoutinesAreValid() {
        StarterRoutines.pushPullLegs().forEach(routine -> assertThat(routine.validate()).as(routine.name()).isEmpty());
    }

    @Test
    void aNewAccountPullsThePushPullLegsRoutines() {
        var response = http().post("/api/v1/auth/register", Json.write(Map.of(
                "email", "starter-" + UUID.randomUUID() + "@example.com", "password", "correct horse", "display_name", "Sam")));
        assertThat(response.statusCode()).isEqualTo(201);
        String token = Json.parse(response.body()).get("access_token").asString();

        var page = http().header("Authorization", "Bearer " + token).get(ChangesController.PATH + "?cursor=0");
        assertThat(page.statusCode()).as(page.body()).isEqualTo(200);
        JsonNode changes = Json.parse(page.body()).get("changes");

        List<String> names = new ArrayList<>();
        List<Long> seqs = new ArrayList<>();
        for (JsonNode change : changes) {
            assertThat(change.get("entity").asString()).isEqualTo("routine");
            names.add(change.get("state").get("data").get("name").asString());
            seqs.add(change.get("change_seq").asLong());
            for (JsonNode exercise : change.get("state").get("data").get("exercises")) {
                assertThat(isBuiltIn(UUID.fromString(exercise.get("exercise_id").asString())))
                        .as(exercise.toString()).isTrue();
            }
        }
        assertThat(names).containsExactly(
                "Day 1: Push A", "Day 2: Pull A", "Day 3: Legs A", "Day 4: Push B", "Day 5: Pull B", "Day 6: Legs B");
        assertThat(seqs).containsExactly(1L, 2L, 3L, 4L, 5L, 6L);
    }

    private boolean isBuiltIn(UUID id) {
        return jdbc.sql("SELECT count(*) FROM exercises WHERE id = ? AND user_id IS NULL").param(id).query(Long.class).single() == 1;
    }
}
