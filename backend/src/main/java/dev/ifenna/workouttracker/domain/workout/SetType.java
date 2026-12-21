package dev.ifenna.workouttracker.domain.workout;

import dev.ifenna.workouttracker.domain.common.WireName;

public enum SetType implements WireName {
    NORMAL, WARMUP, DROPSET, FAILURE;

    @Override
    public String wireName() {
        return WireName.of(this);
    }
}
