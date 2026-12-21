package dev.ifenna.workouttracker.domain.sync;

/** What to do with a mutation, before its payload is checked against other data. */
public sealed interface Decision {

    /** Create the entity at version 1. */
    record Insert() implements Decision {}

    /** Replace the entity's state, live or tombstoned, writing the new version. */
    record Replace(int newVersion) implements Decision {}

    record Delete(int newVersion) implements Decision {}

    /** Nothing to change; report APPLIED with this version (null if the entity never existed). */
    record NoChange(Integer version) implements Decision {}

    record Conflict(ConflictReason reason) implements Decision {}

    record Reject(RejectionCode code, String message) implements Decision {}
}
