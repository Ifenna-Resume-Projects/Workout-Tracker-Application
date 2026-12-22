package dev.ifenna.workouttracker.application.sync;

import dev.ifenna.workouttracker.domain.exercise.ExerciseData;
import dev.ifenna.workouttracker.domain.exercise.ExerciseType;
import dev.ifenna.workouttracker.domain.records.LoggedSet;
import dev.ifenna.workouttracker.domain.records.PersonalRecord;
import dev.ifenna.workouttracker.domain.routine.RoutineData;
import dev.ifenna.workouttracker.domain.sync.MutationResult;
import dev.ifenna.workouttracker.domain.workout.WorkoutData;
import java.util.Collection;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

/** What the sync use case needs from storage. All calls run inside the caller's transaction. */
public final class SyncPorts {

    private SyncPorts() {}

    public interface Users {

        /**
         * Locks the user's row until the transaction ends. Serializes all of one user's sync
         * writes, so version checks can't race and change_seq commits in order.
         *
         * @return false if the user no longer exists
         */
        boolean lock(UUID userId);

        /** The next value of the user's change counter, for the aggregate being written. */
        long nextChangeSeq(UUID userId);

        /** Which version of the starter routines the account has (0: none). */
        int starterRoutinesVersion(UUID userId);

        void setStarterRoutinesVersion(UUID userId, int version);

        /** Up to {@code limit} accounts whose starter routines are older than {@code version}. */
        java.util.List<UUID> belowStarterRoutinesVersion(int version, int limit);
    }

    public interface Ledger {

        Optional<Entry> find(UUID userId, UUID mutationId);

        void record(UUID userId, UUID clientId, Mutation mutation, MutationResult result);

        record Entry(byte[] payloadHash, MutationResult result) {}
    }

    /** Shared by the three aggregate stores. Writes clear deleted_at. */
    public interface AggregateStore<T extends dev.ifenna.workouttracker.domain.sync.EntityData> {

        Optional<Stored<T>> find(UUID id);

        /** The given aggregates that exist, in no particular order, in a fixed number of queries. */
        java.util.List<Stored<T>> findMany(Collection<UUID> ids);

        void insert(UUID userId, UUID id, T data, long changeSeq);

        void replace(UUID id, T data, int newVersion, long changeSeq);

        /** Marks it deleted and removes its child rows. */
        void delete(UUID id, int newVersion, long changeSeq);
    }

    public interface Exercises extends AggregateStore<ExerciseData> {

        /** The user's live exercise with this name, ignoring case. */
        Optional<Stored<ExerciseData>> findLiveByName(UUID userId, String name);

        /** Every built-in exercise, by name ignoring case, in the same order on any database locale. */
        java.util.List<Stored<ExerciseData>> builtIns();

        /** Whether any workout has sets of it. */
        boolean hasHistory(UUID exerciseId);

        /** Types of the given exercises that are built-in or the user's own, deleted or not. */
        Map<UUID, ExerciseType> findUsable(UUID userId, Collection<UUID> ids);
    }

    public interface Routines extends AggregateStore<RoutineData> {

        /** The user's routines, not deleted, with one of these exact names. */
        java.util.List<Stored<RoutineData>> findLiveByNames(UUID userId, Collection<String> names);
    }

    public interface Workouts extends AggregateStore<WorkoutData> {

        /** The given set ids that belong to some other workout. */
        Set<UUID> setIdsUsedElsewhere(Collection<UUID> setIds, UUID workoutId);
    }

    public interface Records {

        /** Every logged set of the exercise by this user, in any workout. */
        java.util.List<LoggedSet> history(UUID userId, UUID exerciseId);

        void replace(UUID userId, UUID exerciseId, Collection<PersonalRecord> records);
    }

    /** The change feed's index: which aggregates changed, without loading them. */
    public interface Changes {

        /**
         * Up to {@code limit} of the user's own aggregates with change_seq above {@code cursor},
         * tombstones included, in change_seq order.
         */
        java.util.List<ChangeRef> after(UUID userId, long cursor, int limit);

        record ChangeRef(dev.ifenna.workouttracker.domain.sync.EntityType type, UUID id, long changeSeq) {}
    }

    public record Stores(Users users, Ledger ledger, Exercises exercises, Routines routines, Workouts workouts, Records records) {}
}
