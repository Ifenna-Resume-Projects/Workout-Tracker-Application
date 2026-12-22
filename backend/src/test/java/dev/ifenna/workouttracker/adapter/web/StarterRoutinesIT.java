package dev.ifenna.workouttracker.adapter.web;

import static org.assertj.core.api.Assertions.assertThat;

import dev.ifenna.workouttracker.application.common.TransactionRunner;
import dev.ifenna.workouttracker.application.sync.StarterRoutineSetup;
import dev.ifenna.workouttracker.domain.routine.RoutineData;
import dev.ifenna.workouttracker.domain.routine.StarterRoutines;
import dev.ifenna.workouttracker.domain.workout.SetType;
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

    @Autowired
    StarterRoutineSetup setup;

    @Autowired
    TransactionRunner transactions;

    @Test
    void starterRoutinesAreValid() {
        StarterRoutines.pushPullLegs().forEach(routine -> assertThat(routine.validate()).as(routine.name()).isEmpty());
    }

    @Test
    void everyExerciseHasFourWorkingSets() {
        for (RoutineData routine : StarterRoutines.pushPullLegs()) {
            assertThat(routine.folder()).isEqualTo("Default routines");
            for (var exercise : routine.exercises()) {
                assertThat(exercise.plannedSets().stream().filter(s -> s.setType() != SetType.WARMUP).count())
                        .as(routine.name() + " " + exercise.exerciseId()).isEqualTo(4);
            }
        }
    }

    @Test
    void aNewAccountPullsThePushPullLegsRoutines() {
        String token = register("starter-" + UUID.randomUUID() + "@example.com");
        JsonNode changes = pull(token);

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
        assertThat(changes.get(0).get("state").get("data").get("folder").asString()).isEqualTo("Default routines");
    }

    @Test
    void anExistingAccountGetsTheNewSetOnceAndKeepsWhatItEdited() {
        String email = "starter-" + UUID.randomUUID() + "@example.com";
        String token = register(email);
        UUID userId = jdbc.sql("SELECT id FROM users WHERE email = ?").param(email).query(UUID.class).single();
        // Make it look like an account from version 1: the three old routines, one of them edited.
        jdbc.sql("DELETE FROM routines WHERE user_id = ?").param(userId).update();
        jdbc.sql("UPDATE users SET starter_routines_version = 1 WHERE id = ?").param(userId).update();
        UUID untouched = UUID.randomUUID();
        UUID edited = UUID.randomUUID();
        jdbc.sql("INSERT INTO routines (id, user_id, name, version, change_seq) VALUES (?, ?, 'Day 1: Push', 1, 7)")
                .params(untouched, userId).update();
        jdbc.sql("INSERT INTO routines (id, user_id, name, version, change_seq) VALUES (?, ?, 'Day 2: Pull', 2, 8)")
                .params(edited, userId).update();
        jdbc.sql("UPDATE users SET change_seq = 8 WHERE id = ?").param(userId).update();

        assertThat(setup.upgradeAll(transactions)).isGreaterThanOrEqualTo(1);
        assertThat(setup.upgradeAll(transactions)).isZero();

        List<String> live = new ArrayList<>();
        List<String> deleted = new ArrayList<>();
        for (JsonNode change : pull(token)) {
            JsonNode state = change.get("state");
            if (state.get("deleted").asBoolean()) {
                deleted.add(state.get("id").asString());
            } else {
                live.add(state.get("data").get("name").asString());
            }
        }
        assertThat(deleted).containsExactly(untouched.toString());
        assertThat(live).containsExactlyInAnyOrder(
                "Day 2: Pull", "Day 1: Push A", "Day 2: Pull A", "Day 3: Legs A", "Day 4: Push B", "Day 5: Pull B", "Day 6: Legs B");
    }

    private String register(String email) {
        var response = http().post("/api/v1/auth/register", Json.write(Map.of(
                "email", email, "password", "correct horse", "display_name", "Sam")));
        assertThat(response.statusCode()).isEqualTo(201);
        return Json.parse(response.body()).get("access_token").asString();
    }

    private JsonNode pull(String token) {
        var page = http().header("Authorization", "Bearer " + token).get(ChangesController.PATH + "?cursor=0");
        assertThat(page.statusCode()).as(page.body()).isEqualTo(200);
        return Json.parse(page.body()).get("changes");
    }

    private boolean isBuiltIn(UUID id) {
        return jdbc.sql("SELECT count(*) FROM exercises WHERE id = ? AND user_id IS NULL").param(id).query(Long.class).single() == 1;
    }
}
