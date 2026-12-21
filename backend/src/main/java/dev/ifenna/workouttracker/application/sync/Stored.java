package dev.ifenna.workouttracker.application.sync;

import dev.ifenna.workouttracker.domain.sync.CurrentState;
import dev.ifenna.workouttracker.domain.sync.EntityData;
import dev.ifenna.workouttracker.domain.sync.EntityState;
import java.time.Instant;
import java.util.UUID;

/**
 * An aggregate as stored. {@code ownerId} is null for built-in exercises. {@code data} is null
 * for a tombstone.
 */
public record Stored<T extends EntityData>(
        UUID id, UUID ownerId, int version, Instant updatedAt, Instant deletedAt, T data) {

    public CurrentState stateFor(UUID userId) {
        if (ownerId == null) {
            return new CurrentState.BuiltIn();
        }
        if (!ownerId.equals(userId)) {
            return new CurrentState.OwnedByOther();
        }
        return deletedAt == null ? new CurrentState.Live(version) : new CurrentState.Tombstone(version);
    }

    public EntityState toState() {
        return new EntityState(id, version, deletedAt != null, updatedAt, deletedAt == null ? data : null);
    }
}
