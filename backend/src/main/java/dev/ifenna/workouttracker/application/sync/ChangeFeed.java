package dev.ifenna.workouttracker.application.sync;

import dev.ifenna.workouttracker.application.common.TransactionRunner;
import dev.ifenna.workouttracker.domain.sync.EntityData;
import dev.ifenna.workouttracker.domain.sync.EntityState;
import dev.ifenna.workouttracker.domain.sync.EntityType;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Pull sync: the user's aggregates that changed after a cursor, oldest change first.
 *
 * <p>The cursor never skips a change. Every sync write locks the user's row and takes the next
 * change_seq under that lock, so one user's writes commit in change_seq order: once a reader
 * sees change_seq N, everything below N has committed. An aggregate written again while a page
 * is read may come back with newer content than its change_seq says; it is sent again under its
 * new change_seq, and clients keep whichever version is higher.
 */
public final class ChangeFeed {

    public static final int DEFAULT_LIMIT = 200;
    public static final int MAX_LIMIT = 500;

    public record Change(EntityType type, long changeSeq, EntityState state) {}

    /** {@code cursor} is the change_seq to ask after next time; unchanged if the page is empty. */
    public record Page(List<Change> changes, long cursor, boolean hasMore) {}

    private final SyncPorts.Changes changes;
    private final SyncPorts.Stores stores;
    private final TransactionRunner transactions;

    public ChangeFeed(SyncPorts.Changes changes, SyncPorts.Stores stores, TransactionRunner transactions) {
        this.changes = changes;
        this.stores = stores;
        this.transactions = transactions;
    }

    public Page after(UUID userId, long cursor, int limit) {
        if (cursor < 0 || limit < 1 || limit > MAX_LIMIT) {
            throw new IllegalArgumentException("cursor must be >= 0 and limit 1.." + MAX_LIMIT);
        }
        return transactions.inTransaction(() -> {
            List<SyncPorts.Changes.ChangeRef> refs = new ArrayList<>(changes.after(userId, cursor, limit + 1));
            boolean hasMore = refs.size() > limit;
            if (hasMore) {
                refs.removeLast();
            }
            Map<EntityType, List<UUID>> idsByType = new EnumMap<>(EntityType.class);
            refs.forEach(ref -> idsByType.computeIfAbsent(ref.type(), t -> new ArrayList<>()).add(ref.id()));

            Map<UUID, EntityState> states = new HashMap<>();
            idsByType.forEach((type, ids) -> store(type).findMany(ids).forEach(s -> states.put(s.id(), s.toState())));

            List<Change> page = new ArrayList<>(refs.size());
            for (SyncPorts.Changes.ChangeRef ref : refs) {
                EntityState state = states.get(ref.id());
                if (state != null) { // rows are never hard-deleted while their user exists
                    page.add(new Change(ref.type(), ref.changeSeq(), state));
                }
            }
            long next = refs.isEmpty() ? cursor : refs.getLast().changeSeq();
            return new Page(page, next, hasMore);
        });
    }

    private SyncPorts.AggregateStore<? extends EntityData> store(EntityType type) {
        return switch (type) {
            case EXERCISE -> stores.exercises();
            case ROUTINE -> stores.routines();
            case WORKOUT -> stores.workouts();
        };
    }
}
