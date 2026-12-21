package dev.ifenna.workouttracker.domain.records;

import dev.ifenna.workouttracker.domain.exercise.ExerciseType;
import dev.ifenna.workouttracker.domain.workout.SetType;
import dev.ifenna.workouttracker.domain.workout.SetValues;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.Comparator;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.function.Function;

/** Computes an exercise's best sets from its full history. Warm-up sets never count. */
public final class PersonalRecords {

    /** Above this many reps, one-rep-max estimates stop being meaningful. */
    static final int MAX_REPS_FOR_1RM = 12;

    private PersonalRecords() {}

    public static Map<RecordType, PersonalRecord> compute(ExerciseType type, List<LoggedSet> sets) {
        Map<RecordType, PersonalRecord> records = new EnumMap<>(RecordType.class);
        for (RecordType record : recordsFor(type)) {
            best(record, sets).ifPresent(best -> records.put(record, best));
        }
        return records;
    }

    /** Which records make sense. Assisted weight is not a record: less assistance is better. */
    static Set<RecordType> recordsFor(ExerciseType type) {
        return switch (type) {
            case WEIGHT_REPS -> Set.of(RecordType.HEAVIEST_WEIGHT, RecordType.BEST_ESTIMATED_1RM, RecordType.BEST_SET_VOLUME);
            case WEIGHTED_BODYWEIGHT -> Set.of(RecordType.HEAVIEST_WEIGHT, RecordType.MOST_REPS);
            case REPS_ONLY, ASSISTED_BODYWEIGHT -> Set.of(RecordType.MOST_REPS);
            case DURATION -> Set.of(RecordType.LONGEST_DURATION);
            case WEIGHT_DURATION -> Set.of(RecordType.HEAVIEST_WEIGHT, RecordType.LONGEST_DURATION);
            case DISTANCE_DURATION -> Set.of(RecordType.LONGEST_DISTANCE, RecordType.LONGEST_DURATION);
            case WEIGHT_DISTANCE -> Set.of(RecordType.HEAVIEST_WEIGHT, RecordType.LONGEST_DISTANCE);
        };
    }

    private static Optional<PersonalRecord> best(RecordType type, List<LoggedSet> sets) {
        Function<SetValues, BigDecimal> measure = switch (type) {
            case HEAVIEST_WEIGHT -> SetValues::weightKg;
            case MOST_REPS -> v -> decimal(v.reps());
            case LONGEST_DURATION -> v -> decimal(v.durationSeconds());
            case LONGEST_DISTANCE -> SetValues::distanceM;
            case BEST_SET_VOLUME -> v -> v.weightKg() == null || v.reps() == null
                    ? null : v.weightKg().multiply(BigDecimal.valueOf(v.reps()));
            case BEST_ESTIMATED_1RM -> PersonalRecords::epley;
        };
        // Highest value wins; on a tie, whoever got there first keeps it.
        Comparator<LoggedSet> byPerformance = Comparator.<LoggedSet, BigDecimal>comparing(s -> measure.apply(s.values()))
                .reversed()
                .thenComparing(LoggedSet::performedAt)
                .thenComparing(LoggedSet::setId);
        return sets.stream()
                .filter(s -> s.values().setType() != SetType.WARMUP)
                .filter(s -> {
                    BigDecimal value = measure.apply(s.values());
                    return value != null && value.signum() > 0;
                })
                .min(byPerformance)
                .map(s -> new PersonalRecord(type, scaled(measure.apply(s.values())), s.setId(), s.performedAt()));
    }

    /** Epley: weight × (1 + reps / 30). One rep is the weight itself. */
    static BigDecimal epley(SetValues values) {
        if (values.weightKg() == null || values.reps() == null || values.reps() < 1 || values.reps() > MAX_REPS_FOR_1RM) {
            return null;
        }
        if (values.reps() == 1) {
            return values.weightKg();
        }
        return values.weightKg().multiply(BigDecimal.valueOf(30 + values.reps()))
                .divide(BigDecimal.valueOf(30), 3, RoundingMode.HALF_UP);
    }

    private static BigDecimal decimal(Integer value) {
        return value == null ? null : BigDecimal.valueOf(value);
    }

    private static BigDecimal scaled(BigDecimal value) {
        return value.setScale(3, RoundingMode.HALF_UP);
    }
}
