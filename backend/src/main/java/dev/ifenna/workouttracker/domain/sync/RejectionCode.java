package dev.ifenna.workouttracker.domain.sync;

import dev.ifenna.workouttracker.domain.common.WireName;

public enum RejectionCode implements WireName {
    INVALID_PAYLOAD, READ_ONLY, ID_TAKEN, MUTATION_ID_REUSED;

    @Override
    public String wireName() {
        return WireName.of(this);
    }
}
