package dev.ifenna.workouttracker.domain.sync;

import dev.ifenna.workouttracker.domain.common.WireName;

public enum EntityType implements WireName {
    EXERCISE, ROUTINE, WORKOUT;

    @Override
    public String wireName() {
        return WireName.of(this);
    }
}
