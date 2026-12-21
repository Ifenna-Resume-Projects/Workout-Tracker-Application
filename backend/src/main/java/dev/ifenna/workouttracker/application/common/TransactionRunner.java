package dev.ifenna.workouttracker.application.common;

import java.util.function.Supplier;

/** Runs work in one database transaction. Rolls back if the work throws. */
public interface TransactionRunner {

    <T> T inTransaction(Supplier<T> work);
}
