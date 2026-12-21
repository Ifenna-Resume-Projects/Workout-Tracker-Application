package dev.ifenna.workouttracker.application.sync;

import dev.ifenna.workouttracker.application.auth.AccountSetup;
import dev.ifenna.workouttracker.domain.routine.RoutineData;
import dev.ifenna.workouttracker.domain.routine.StarterRoutines;
import java.util.UUID;

/**
 * Gives a new account the starter routines. Each gets its own change_seq, as if the user had
 * pushed it, so the first pull brings them to every device. Being server-side, they are
 * created once per account however many devices sign in.
 */
public final class StarterRoutineSetup implements AccountSetup {

    private final SyncPorts.Users users;
    private final SyncPorts.Routines routines;

    public StarterRoutineSetup(SyncPorts.Users users, SyncPorts.Routines routines) {
        this.users = users;
        this.routines = routines;
    }

    @Override
    public void prepare(UUID userId) {
        for (RoutineData routine : StarterRoutines.pushPullLegs()) {
            routines.insert(userId, UUID.randomUUID(), routine, users.nextChangeSeq(userId));
        }
    }
}
