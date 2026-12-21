package dev.ifenna.workouttracker.application.sync;

import dev.ifenna.workouttracker.domain.common.ValidationError;
import dev.ifenna.workouttracker.domain.sync.EntityData;
import dev.ifenna.workouttracker.domain.sync.EntityType;
import dev.ifenna.workouttracker.domain.sync.Operation;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;

/**
 * One queued client change, with a valid envelope. Its payload may still be invalid: that is
 * reported per mutation as REJECTED, not by failing the whole request.
 *
 * @param payloadHash SHA-256 identifying the mutation's content, to detect a reused mutation_id
 */
public record Mutation(
        UUID mutationId,
        EntityType entity,
        Operation operation,
        UUID entityId,
        Integer baseVersion,
        byte[] payloadHash,
        Payload payload) {

    public sealed interface Payload {

        /** A delete carries no payload. */
        record None() implements Payload {}

        record Parsed(EntityData data) implements Payload {}

        /** The JSON didn't have the right shape, such as a string where a number belongs. */
        record Invalid(List<ValidationError> errors) implements Payload {}
    }

    @Override
    public boolean equals(Object other) {
        return other instanceof Mutation m
                && mutationId.equals(m.mutationId)
                && entity == m.entity
                && operation == m.operation
                && entityId.equals(m.entityId)
                && java.util.Objects.equals(baseVersion, m.baseVersion)
                && Arrays.equals(payloadHash, m.payloadHash)
                && payload.equals(m.payload);
    }

    @Override
    public int hashCode() {
        return mutationId.hashCode();
    }

    @Override
    public String toString() {
        return "Mutation[" + mutationId + " " + operation + " " + entity + " " + entityId + " base=" + baseVersion + "]";
    }
}
