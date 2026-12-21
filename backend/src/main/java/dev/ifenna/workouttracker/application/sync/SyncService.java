package dev.ifenna.workouttracker.application.sync;

import dev.ifenna.workouttracker.application.common.TransactionRunner;
import dev.ifenna.workouttracker.application.sync.SyncPorts.AggregateStore;
import dev.ifenna.workouttracker.domain.common.ValidationError;
import dev.ifenna.workouttracker.domain.exercise.ExerciseData;
import dev.ifenna.workouttracker.domain.exercise.ExerciseType;
import dev.ifenna.workouttracker.domain.records.PersonalRecords;
import dev.ifenna.workouttracker.domain.routine.RoutineData;
import dev.ifenna.workouttracker.domain.sync.ConflictReason;
import dev.ifenna.workouttracker.domain.sync.ConflictRules;
import dev.ifenna.workouttracker.domain.sync.Decision;
import dev.ifenna.workouttracker.domain.sync.EntityData;
import dev.ifenna.workouttracker.domain.sync.EntityState;
import dev.ifenna.workouttracker.domain.sync.MutationResult;
import dev.ifenna.workouttracker.domain.sync.MutationResult.Conflict;
import dev.ifenna.workouttracker.domain.sync.MutationResult.Rejection;
import dev.ifenna.workouttracker.domain.sync.RejectionCode;
import dev.ifenna.workouttracker.domain.workout.WorkoutData;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

/**
 * Applies pushed mutations, following docs/sync-protocol.md.
 *
 * <p>Each mutation is decided in its own transaction, in order. Its effect and its ledger entry
 * commit together, so a mutation takes effect at most once however often it is retried. If one
 * fails unexpectedly, processing stops and the exception propagates: the ones before it stay
 * committed and will be reported as DUPLICATE on a retry.
 */
public final class SyncService {

    private final SyncPorts.Stores stores;
    private final TransactionRunner transactions;

    public SyncService(SyncPorts.Stores stores, TransactionRunner transactions) {
        this.stores = stores;
        this.transactions = transactions;
    }

    public List<MutationResult> push(UUID userId, UUID clientId, List<Mutation> mutations) {
        List<MutationResult> results = new ArrayList<>(mutations.size());
        for (Mutation mutation : mutations) {
            results.add(transactions.inTransaction(() -> apply(userId, clientId, mutation)));
        }
        return results;
    }

    private MutationResult apply(UUID userId, UUID clientId, Mutation mutation) {
        if (!stores.users().lock(userId)) {
            throw new IllegalStateException("user " + userId + " no longer exists");
        }

        Optional<SyncPorts.Ledger.Entry> seen = stores.ledger().find(userId, mutation.mutationId());
        if (seen.isPresent()) {
            if (!Arrays.equals(seen.get().payloadHash(), mutation.payloadHash())) {
                return MutationResult.rejected(mutation.mutationId(), new Rejection(
                        RejectionCode.MUTATION_ID_REUSED, "mutation_id was already used for different content", null));
            }
            return seen.get().result().asReplay();
        }

        MutationResult result = decide(userId, mutation);
        stores.ledger().record(userId, clientId, mutation, result);
        return result;
    }

    private MutationResult decide(UUID userId, Mutation mutation) {
        UUID id = mutation.mutationId();
        if (mutation.payload() instanceof Mutation.Payload.Invalid invalid) {
            return MutationResult.rejected(id, Rejection.of(RejectionCode.INVALID_PAYLOAD, invalid.errors()));
        }

        AggregateStore<?> store = storeFor(mutation);
        Optional<? extends Stored<?>> current = store.find(mutation.entityId());
        Decision decision = ConflictRules.decide(
                mutation.operation(),
                mutation.baseVersion(),
                current.map(s -> s.stateFor(userId)).orElse(new dev.ifenna.workouttracker.domain.sync.CurrentState.Absent()));

        return switch (decision) {
            case Decision.Conflict c -> conflict(id, c.reason(), current.filter(s -> userId.equals(s.ownerId())));
            case Decision.Reject r -> MutationResult.rejected(id, new Rejection(r.code(), r.message(), null));
            case Decision.NoChange n -> MutationResult.applied(id, n.version());
            case Decision.Delete d -> {
                Set<UUID> affectedExercises = exercisesOf(current);
                store.delete(mutation.entityId(), d.newVersion(), stores.users().nextChangeSeq(userId));
                if (mutation.entity() == dev.ifenna.workouttracker.domain.sync.EntityType.WORKOUT) {
                    recomputeRecords(userId, affectedExercises);
                }
                yield MutationResult.applied(id, d.newVersion());
            }
            case Decision.Insert i -> write(userId, mutation, current, 1);
            case Decision.Replace r -> write(userId, mutation, current, r.newVersion());
        };
    }

    /** Checks the payload against other data, then inserts or replaces the aggregate. */
    private MutationResult write(UUID userId, Mutation mutation, Optional<? extends Stored<?>> current, int version) {
        UUID id = mutation.mutationId();
        EntityData data = ((Mutation.Payload.Parsed) mutation.payload()).data();

        List<ValidationError> errors = data.validate();
        if (!errors.isEmpty()) {
            return MutationResult.rejected(id, Rejection.of(RejectionCode.INVALID_PAYLOAD, errors));
        }

        // References: the exercises it uses (and a workout's routine) must exist for this user.
        Map<UUID, ExerciseType> exerciseTypes = stores.exercises().findUsable(userId, data.exerciseIds());
        Set<UUID> missing = new LinkedHashSet<>(data.exerciseIds());
        missing.removeAll(exerciseTypes.keySet());
        if (data instanceof WorkoutData workout && workout.routineId() != null) {
            boolean routineUsable = stores.routines().find(workout.routineId())
                    .filter(r -> userId.equals(r.ownerId()))
                    .isPresent();
            if (!routineUsable) {
                missing.add(workout.routineId());
            }
        }
        if (!missing.isEmpty()) {
            return MutationResult.conflict(id, new Conflict(ConflictReason.MISSING_REFERENCE, null, null, List.copyOf(missing)));
        }

        long changeSeq;
        switch (data) {
            case ExerciseData exercise -> {
                Optional<Stored<ExerciseData>> sameName = stores.exercises().findLiveByName(userId, exercise.name())
                        .filter(other -> !other.id().equals(mutation.entityId()));
                if (sameName.isPresent()) {
                    return MutationResult.conflict(id, new Conflict(
                            ConflictReason.DUPLICATE_NAME, sameName.get().version(), sameName.get().toState(), List.of()));
                }
                if (current.isPresent() && current.get().data() instanceof ExerciseData before
                        && before.exerciseType() != exercise.exerciseType()
                        && stores.exercises().hasHistory(mutation.entityId())) {
                    return MutationResult.rejected(id, new Rejection(RejectionCode.INVALID_PAYLOAD,
                            "/exercise_type can't change once the exercise has logged sets", "/exercise_type"));
                }
                changeSeq = stores.users().nextChangeSeq(userId);
                save(stores.exercises(), userId, mutation, exercise, version, changeSeq);
            }
            case RoutineData routine -> {
                changeSeq = stores.users().nextChangeSeq(userId);
                save(stores.routines(), userId, mutation, routine, version, changeSeq);
            }
            case WorkoutData workout -> {
                // Now that the exercise types are known, check which values each set has.
                List<ValidationError> setErrors = workout.validate(exerciseTypes);
                if (!setErrors.isEmpty()) {
                    return MutationResult.rejected(id, Rejection.of(RejectionCode.INVALID_PAYLOAD, setErrors));
                }
                // Set ids are global keys, so one already used elsewhere can't be stored here.
                Set<UUID> taken = stores.workouts().setIdsUsedElsewhere(workout.setIds(), mutation.entityId());
                if (!taken.isEmpty()) {
                    return MutationResult.rejected(id, Rejection.of(RejectionCode.ID_TAKEN,
                            List.of(new ValidationError(pathOfSet(workout, taken), "is already used by another set"))));
                }
                Set<UUID> affected = exercisesOf(current);
                affected.addAll(workout.exerciseIds());
                changeSeq = stores.users().nextChangeSeq(userId);
                save(stores.workouts(), userId, mutation, workout, version, changeSeq);
                recomputeRecords(userId, affected, exerciseTypes);
            }
            default -> throw new IllegalArgumentException("unknown aggregate " + data.getClass());
        }
        return MutationResult.applied(id, version);
    }

    private static <T extends EntityData> void save(
            AggregateStore<T> store, UUID userId, Mutation mutation, T data, int version, long changeSeq) {
        if (version == 1) {
            store.insert(userId, mutation.entityId(), data, changeSeq);
        } else {
            store.replace(mutation.entityId(), data, version, changeSeq);
        }
    }

    private void recomputeRecords(UUID userId, Set<UUID> exerciseIds) {
        recomputeRecords(userId, exerciseIds, stores.exercises().findUsable(userId, exerciseIds));
    }

    /** Personal records are derived data, rebuilt in the same transaction as the workout change. */
    private void recomputeRecords(UUID userId, Set<UUID> exerciseIds, Map<UUID, ExerciseType> types) {
        for (UUID exerciseId : exerciseIds) {
            ExerciseType type = types.get(exerciseId);
            if (type != null) {
                var records = PersonalRecords.compute(type, stores.records().history(userId, exerciseId));
                stores.records().replace(userId, exerciseId, records.values());
            }
        }
    }

    private MutationResult conflict(UUID mutationId, ConflictReason reason, Optional<? extends Stored<?>> current) {
        EntityState state = current.map(Stored::toState).orElse(null);
        Integer version = current.map(Stored::version).orElse(null);
        return MutationResult.conflict(mutationId, new Conflict(reason, version, state, List.of()));
    }

    private AggregateStore<?> storeFor(Mutation mutation) {
        return switch (mutation.entity()) {
            case EXERCISE -> stores.exercises();
            case ROUTINE -> stores.routines();
            case WORKOUT -> stores.workouts();
        };
    }

    private static Set<UUID> exercisesOf(Optional<? extends Stored<?>> current) {
        Set<UUID> ids = new LinkedHashSet<>();
        current.map(Stored::data).ifPresent(data -> ids.addAll(data.exerciseIds()));
        return ids;
    }

    private static String pathOfSet(WorkoutData workout, Set<UUID> setIds) {
        for (int e = 0; e < workout.exercises().size(); e++) {
            var sets = workout.exercises().get(e).sets();
            for (int s = 0; s < sets.size(); s++) {
                if (setIds.contains(sets.get(s).id())) {
                    return "/exercises/" + e + "/sets/" + s + "/id";
                }
            }
        }
        return "/exercises";
    }
}
