package dev.ifenna.workouttracker.domain.sync;

import java.time.Instant;
import java.util.UUID;

/** The server's copy of an aggregate, sent with conflicts. {@code data} is null for a tombstone. */
public record EntityState(UUID id, int version, boolean deleted, Instant updatedAt, EntityData data) {}
