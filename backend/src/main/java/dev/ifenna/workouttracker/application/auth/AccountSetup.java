package dev.ifenna.workouttracker.application.auth;

import java.util.UUID;

/** Prepares a new account, inside the transaction that creates it. */
@FunctionalInterface
public interface AccountSetup {

    AccountSetup NONE = userId -> {};

    void prepare(UUID userId);
}
