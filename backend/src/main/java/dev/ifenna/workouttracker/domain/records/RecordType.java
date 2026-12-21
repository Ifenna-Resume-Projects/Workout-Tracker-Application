package dev.ifenna.workouttracker.domain.records;

import dev.ifenna.workouttracker.domain.common.WireName;

public enum RecordType implements WireName {
    HEAVIEST_WEIGHT, BEST_ESTIMATED_1RM, MOST_REPS, BEST_SET_VOLUME, LONGEST_DURATION, LONGEST_DISTANCE;

    @Override
    public String wireName() {
        return WireName.of(this);
    }
}
