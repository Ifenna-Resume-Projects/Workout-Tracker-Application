package dev.ifenna.workouttracker.domain.sync;

/** What the server holds for a mutation's entity_id, from the requesting user's point of view. */
public sealed interface CurrentState {

    record Absent() implements CurrentState {}

    /** Belongs to another user. Treated as absent, except that its id can't be reused. */
    record OwnedByOther() implements CurrentState {}

    /** A built-in catalog exercise: no one may change it. */
    record BuiltIn() implements CurrentState {}

    record Live(int version) implements CurrentState {}

    record Tombstone(int version) implements CurrentState {}
}
