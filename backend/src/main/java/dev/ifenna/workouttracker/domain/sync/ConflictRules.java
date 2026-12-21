package dev.ifenna.workouttracker.domain.sync;

import dev.ifenna.workouttracker.domain.sync.CurrentState.Absent;
import dev.ifenna.workouttracker.domain.sync.CurrentState.BuiltIn;
import dev.ifenna.workouttracker.domain.sync.CurrentState.Live;
import dev.ifenna.workouttracker.domain.sync.CurrentState.OwnedByOther;
import dev.ifenna.workouttracker.domain.sync.CurrentState.Tombstone;

/**
 * The conflict table from docs/sync-protocol.md, as one pure function. Optimistic concurrency
 * per aggregate: a change applies only to the version it was based on. Device clocks are never
 * consulted.
 */
public final class ConflictRules {

    private ConflictRules() {}

    public static Decision decide(Operation operation, Integer baseVersion, CurrentState current) {
        return switch (operation) {
            case CREATE -> switch (current) {
                case Absent a -> new Decision.Insert();
                case Live l -> new Decision.Conflict(ConflictReason.ALREADY_EXISTS);
                case Tombstone t -> new Decision.Conflict(ConflictReason.ALREADY_EXISTS);
                case OwnedByOther o -> new Decision.Reject(RejectionCode.ID_TAKEN, "entity_id is already in use");
                case BuiltIn b -> new Decision.Reject(RejectionCode.ID_TAKEN, "entity_id is already in use");
            };
            case UPDATE -> switch (current) {
                case Absent a -> new Decision.Conflict(ConflictReason.NOT_FOUND);
                case OwnedByOther o -> new Decision.Conflict(ConflictReason.NOT_FOUND);
                case BuiltIn b -> readOnly();
                case Live l -> l.version() == baseVersion
                        ? new Decision.Replace(l.version() + 1)
                        : new Decision.Conflict(ConflictReason.VERSION_MISMATCH);
                // An edit made against the deleted version restores the entity.
                case Tombstone t -> t.version() == baseVersion
                        ? new Decision.Replace(t.version() + 1)
                        : new Decision.Conflict(ConflictReason.DELETED);
            };
            case DELETE -> switch (current) {
                // Deletes converge: deleting what isn't there is already done.
                case Absent a -> new Decision.NoChange(null);
                case OwnedByOther o -> new Decision.NoChange(null);
                case Tombstone t -> new Decision.NoChange(t.version());
                case BuiltIn b -> readOnly();
                case Live l -> l.version() == baseVersion
                        ? new Decision.Delete(l.version() + 1)
                        : new Decision.Conflict(ConflictReason.VERSION_MISMATCH);
            };
        };
    }

    private static Decision readOnly() {
        return new Decision.Reject(RejectionCode.READ_ONLY, "built-in exercises can't be changed");
    }
}
