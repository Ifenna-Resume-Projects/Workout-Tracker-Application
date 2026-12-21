package dev.ifenna.workouttracker.domain.records;

import static org.assertj.core.api.Assertions.assertThat;

import dev.ifenna.workouttracker.domain.exercise.ExerciseType;
import dev.ifenna.workouttracker.domain.workout.SetType;
import dev.ifenna.workouttracker.domain.workout.SetValues;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class PersonalRecordsTest {

    private static final Instant DAY1 = Instant.parse("2026-01-01T10:00:00Z");
    private static final Instant DAY2 = Instant.parse("2026-01-08T10:00:00Z");

    private static LoggedSet set(Instant when, SetType type, String weight, Integer reps) {
        return new LoggedSet(UUID.randomUUID(), when, new SetValues(type, new BigDecimal(weight), reps, null, null));
    }

    @Test
    void weightRepsRecords() {
        var heavy = set(DAY1, SetType.NORMAL, "140", 1);
        var volume = set(DAY2, SetType.NORMAL, "100", 10);
        var warmup = set(DAY2, SetType.WARMUP, "200", 1);  // warm-ups never count
        var records = PersonalRecords.compute(ExerciseType.WEIGHT_REPS, List.of(heavy, volume, warmup));

        assertThat(records).containsOnlyKeys(RecordType.HEAVIEST_WEIGHT, RecordType.BEST_ESTIMATED_1RM, RecordType.BEST_SET_VOLUME);
        assertThat(records.get(RecordType.HEAVIEST_WEIGHT).setId()).isEqualTo(heavy.setId());
        assertThat(records.get(RecordType.HEAVIEST_WEIGHT).value()).isEqualByComparingTo("140");
        assertThat(records.get(RecordType.BEST_SET_VOLUME).value()).isEqualByComparingTo("1000");
        // 100 × (1 + 10/30) = 133.333 is below 140 × 1, so the single still holds the 1RM record.
        assertThat(records.get(RecordType.BEST_ESTIMATED_1RM).setId()).isEqualTo(heavy.setId());
    }

    @Test
    void earliestSetKeepsATiedRecord() {
        var first = set(DAY1, SetType.NORMAL, "100", 5);
        var later = set(DAY2, SetType.NORMAL, "100", 5);
        var records = PersonalRecords.compute(ExerciseType.WEIGHT_REPS, List.of(later, first));
        assertThat(records.get(RecordType.HEAVIEST_WEIGHT).achievedAt()).isEqualTo(DAY1);
    }

    @Test
    void oneRepMaxIgnoresHighRepSets() {
        assertThat(PersonalRecords.epley(new SetValues(SetType.NORMAL, new BigDecimal("60"), 13, null, null))).isNull();
        assertThat(PersonalRecords.epley(new SetValues(SetType.NORMAL, new BigDecimal("90"), 6, null, null)))
                .isEqualByComparingTo("108");
    }

    @Test
    void assistedWeightIsNotARecord() {
        var records = PersonalRecords.compute(ExerciseType.ASSISTED_BODYWEIGHT,
                List.of(set(DAY1, SetType.NORMAL, "40", 8), set(DAY2, SetType.NORMAL, "20", 6)));
        assertThat(records).containsOnlyKeys(RecordType.MOST_REPS);
        assertThat(records.get(RecordType.MOST_REPS).value()).isEqualByComparingTo("8");
    }

    @Test
    void noHistoryNoRecords() {
        assertThat(PersonalRecords.compute(ExerciseType.WEIGHT_REPS, List.of())).isEmpty();
    }
}
