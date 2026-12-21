package dev.ifenna.workouttracker.domain.exercise;

import dev.ifenna.workouttracker.domain.common.WireName;
import java.util.EnumSet;
import java.util.Set;

/** What a set of this exercise records. Every listed value is required; the others must be empty. */
public enum ExerciseType implements WireName {
    WEIGHT_REPS(SetField.WEIGHT, SetField.REPS),
    REPS_ONLY(SetField.REPS),
    WEIGHTED_BODYWEIGHT(SetField.WEIGHT, SetField.REPS),  // weight is the added load
    ASSISTED_BODYWEIGHT(SetField.WEIGHT, SetField.REPS),  // weight is the assistance; lower is harder
    DURATION(SetField.DURATION),
    WEIGHT_DURATION(SetField.WEIGHT, SetField.DURATION),
    DISTANCE_DURATION(SetField.DISTANCE, SetField.DURATION),
    WEIGHT_DISTANCE(SetField.WEIGHT, SetField.DISTANCE);

    private final Set<SetField> fields;

    ExerciseType(SetField first, SetField... rest) {
        this.fields = EnumSet.of(first, rest);
    }

    public Set<SetField> fields() {
        return fields;
    }

    @Override
    public String wireName() {
        return WireName.of(this);
    }

    public enum SetField {
        WEIGHT("weight_kg"),
        REPS("reps"),
        DURATION("duration_seconds"),
        DISTANCE("distance_m");

        private final String jsonName;

        SetField(String jsonName) {
            this.jsonName = jsonName;
        }

        public String jsonName() {
            return jsonName;
        }
    }
}
