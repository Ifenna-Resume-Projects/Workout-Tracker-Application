package dev.ifenna.workouttracker.domain.records;

import dev.ifenna.workouttracker.domain.workout.SetValues;
import java.time.Instant;
import java.util.UUID;

/** One historical set of an exercise, with when its workout happened. */
public record LoggedSet(UUID setId, Instant performedAt, SetValues values) {}
