package dev.ifenna.workouttracker.domain.sync;

import dev.ifenna.workouttracker.domain.common.ValidationError;
import java.util.List;
import java.util.UUID;

/**
 * The outcome of one mutation. Exactly one of the optional parts is set, according to status:
 * entityVersion for APPLIED and DUPLICATE (null when deleting something the server never had),
 * conflict for CONFLICT, error for REJECTED.
 */
public record MutationResult(
        UUID mutationId, MutationStatus status, Integer entityVersion, Conflict conflict, Rejection error) {

    public record Conflict(ConflictReason reason, Integer serverVersion, EntityState serverEntity, List<UUID> missingIds) {

        public Conflict {
            missingIds = List.copyOf(missingIds);
        }
    }

    public record Rejection(RejectionCode code, String message, String path) {

        public static Rejection of(RejectionCode code, List<ValidationError> errors) {
            ValidationError first = errors.getFirst();
            String more = errors.size() > 1 ? " (and " + (errors.size() - 1) + " more)" : "";
            return new Rejection(code, first.path() + " " + first.message() + more, first.path());
        }
    }

    public static MutationResult applied(UUID mutationId, Integer version) {
        return new MutationResult(mutationId, MutationStatus.APPLIED, version, null, null);
    }

    public static MutationResult conflict(UUID mutationId, Conflict conflict) {
        return new MutationResult(mutationId, MutationStatus.CONFLICT, null, conflict, null);
    }

    public static MutationResult rejected(UUID mutationId, Rejection rejection) {
        return new MutationResult(mutationId, MutationStatus.REJECTED, null, null, rejection);
    }

    /** How a stored result is reported when the same mutation arrives again. */
    public MutationResult asReplay() {
        return status == MutationStatus.APPLIED
                ? new MutationResult(mutationId, MutationStatus.DUPLICATE, entityVersion, null, null)
                : this;
    }
}
