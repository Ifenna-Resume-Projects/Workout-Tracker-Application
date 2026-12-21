package dev.ifenna.workouttracker.domain.records;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

public record PersonalRecord(RecordType type, BigDecimal value, UUID setId, Instant achievedAt) {}
