package dev.ifenna.workouttracker.domain.sync;

import dev.ifenna.workouttracker.domain.common.WireName;

public enum Operation implements WireName {
    CREATE, UPDATE, DELETE;

    @Override
    public String wireName() {
        return WireName.of(this);
    }
}
