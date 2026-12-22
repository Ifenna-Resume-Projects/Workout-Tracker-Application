package dev.ifenna.workouttracker.application.sync;

import dev.ifenna.workouttracker.application.auth.AccountSetup;
import dev.ifenna.workouttracker.application.common.TransactionRunner;
import dev.ifenna.workouttracker.domain.routine.RoutineData;
import dev.ifenna.workouttracker.domain.routine.StarterRoutines;
import java.util.List;
import java.util.UUID;

/**
 * Gives accounts the starter routines. Each routine gets its own change_seq, as if the user had
 * pushed it, so the next pull brings it to every device. Being server-side, they are created
 * once per account however many devices sign in.
 *
 * <p>Accounts remember which version of the set they have, so a new version
 * ({@link StarterRoutines#VERSION}) reaches existing accounts too, once.
 */
public final class StarterRoutineSetup implements AccountSetup {

    private static final int BATCH = 100;

    private final SyncPorts.Users users;
    private final SyncPorts.Routines routines;

    public StarterRoutineSetup(SyncPorts.Users users, SyncPorts.Routines routines) {
        this.users = users;
        this.routines = routines;
    }

    /** A new account, inside the registration's transaction. */
    @Override
    public void prepare(UUID userId) {
        insertCurrent(userId);
    }

    /**
     * Brings one existing account up to the current version, inside the caller's transaction.
     * Older starter routines the user never edited are replaced; edited ones are theirs and stay.
     *
     * @return whether it changed anything
     */
    public boolean upgrade(UUID userId) {
        // The lock serializes this with the user's own sync writes, and with another upgrade.
        if (!users.lock(userId) || users.starterRoutinesVersion(userId) >= StarterRoutines.VERSION) {
            return false;
        }
        for (Stored<RoutineData> old : routines.findLiveByNames(userId, StarterRoutines.VERSION_1_NAMES)) {
            if (old.version() == 1) {
                routines.delete(old.id(), old.version() + 1, users.nextChangeSeq(userId));
            }
        }
        insertCurrent(userId);
        return true;
    }

    /** Upgrades every account that needs it, one transaction each. Returns how many changed. */
    public int upgradeAll(TransactionRunner transactions) {
        int changed = 0;
        List<UUID> batch;
        do {
            batch = users.belowStarterRoutinesVersion(StarterRoutines.VERSION, BATCH);
            for (UUID userId : batch) {
                if (transactions.inTransaction(() -> upgrade(userId))) {
                    changed++;
                }
            }
        } while (batch.size() == BATCH);
        return changed;
    }

    private void insertCurrent(UUID userId) {
        for (RoutineData routine : StarterRoutines.pushPullLegs()) {
            routines.insert(userId, UUID.randomUUID(), routine, users.nextChangeSeq(userId));
        }
        users.setStarterRoutinesVersion(userId, StarterRoutines.VERSION);
    }
}
