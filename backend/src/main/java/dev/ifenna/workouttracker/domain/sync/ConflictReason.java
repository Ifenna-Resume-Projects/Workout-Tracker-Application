package dev.ifenna.workouttracker.domain.sync;

import dev.ifenna.workouttracker.domain.common.WireName;

public enum ConflictReason implements WireName {
    VERSION_MISMATCH, DELETED, NOT_FOUND, ALREADY_EXISTS, DUPLICATE_NAME, MISSING_REFERENCE;

    @Override
    public String wireName() {
        return WireName.of(this);
    }
}
