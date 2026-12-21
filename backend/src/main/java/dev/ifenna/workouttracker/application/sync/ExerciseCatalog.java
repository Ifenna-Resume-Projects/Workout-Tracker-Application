package dev.ifenna.workouttracker.application.sync;

import dev.ifenna.workouttracker.application.common.TransactionRunner;
import dev.ifenna.workouttracker.domain.exercise.ExerciseData;
import java.util.List;
import java.util.UUID;
import java.util.function.Function;

/**
 * The built-in exercises every user can reference. They change only with a migration, which
 * needs a restart, so the first read is kept for the life of the process.
 */
public final class ExerciseCatalog {

    public record Entry(UUID id, ExerciseData data) {}

    /** The entries and a value derived from them once (the encoded response, say). */
    public record Snapshot<T>(List<Entry> entries, T derived) {}

    private final SyncPorts.Exercises exercises;
    private final TransactionRunner transactions;
    private volatile Snapshot<?> cached;

    public ExerciseCatalog(SyncPorts.Exercises exercises, TransactionRunner transactions) {
        this.exercises = exercises;
        this.transactions = transactions;
    }

    @SuppressWarnings("unchecked")
    public <T> Snapshot<T> get(Function<List<Entry>, T> derive) {
        Snapshot<?> snapshot = cached;
        if (snapshot == null) {
            List<Entry> entries = transactions.inTransaction(() -> exercises.builtIns()).stream()
                    .map(s -> new Entry(s.id(), s.data()))
                    .toList();
            snapshot = new Snapshot<>(entries, derive.apply(entries));
            cached = snapshot;
        }
        return (Snapshot<T>) snapshot;
    }
}
