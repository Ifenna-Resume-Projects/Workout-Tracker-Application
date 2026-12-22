package dev.ifenna.workouttracker.config;

import dev.ifenna.workouttracker.adapter.security.AuthProperties;
import dev.ifenna.workouttracker.adapter.security.RateLimitProperties;
import dev.ifenna.workouttracker.application.auth.AccessTokenIssuer;
import dev.ifenna.workouttracker.application.auth.AccountSetup;
import dev.ifenna.workouttracker.application.auth.AuthLimits;
import dev.ifenna.workouttracker.application.auth.AuthService;
import dev.ifenna.workouttracker.application.auth.PasswordHasher;
import dev.ifenna.workouttracker.application.auth.RefreshTokenStore;
import dev.ifenna.workouttracker.application.auth.UserStore;
import dev.ifenna.workouttracker.application.common.RateLimiter;
import dev.ifenna.workouttracker.application.common.TransactionRunner;
import dev.ifenna.workouttracker.application.sync.ChangeFeed;
import dev.ifenna.workouttracker.application.sync.ExerciseCatalog;
import dev.ifenna.workouttracker.application.sync.IdempotentRequests;
import dev.ifenna.workouttracker.application.sync.StarterRoutineSetup;
import dev.ifenna.workouttracker.application.sync.SyncPorts;
import dev.ifenna.workouttracker.application.sync.SyncService;
import java.time.Clock;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationRunner;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;

/** Creates the framework-free use cases as Spring beans. The only place they meet Spring. */
@Configuration
@EnableScheduling
class ApplicationConfig {

    private static final Logger log = LoggerFactory.getLogger(ApplicationConfig.class);

    @Bean
    Clock clock() {
        return Clock.systemUTC();
    }

    @Bean
    AuthService authService(
            UserStore users,
            RefreshTokenStore refreshTokens,
            PasswordHasher hasher,
            AccessTokenIssuer accessTokens,
            TransactionRunner transactions,
            Clock clock,
            AuthProperties properties,
            RateLimitProperties limits,
            StarterRoutineSetup starterRoutines,
            @Value("${app.starter-routines:true}") boolean starterRoutinesOn) {
        var authLimits = new AuthLimits(
                new RateLimiter(limits.failedLogInsPerEmail(), clock, limits.maxTrackedKeys()),
                new RateLimiter(limits.registrations(), clock, 1));
        AccountSetup setup = starterRoutinesOn ? starterRoutines : AccountSetup.NONE;
        return new AuthService(
                users, refreshTokens, hasher, accessTokens, transactions, clock, properties.refreshTokenLifetime(), authLimits,
                setup);
    }

    @Bean
    StarterRoutineSetup starterRoutineSetup(SyncPorts.Users users, SyncPorts.Routines routines) {
        return new StarterRoutineSetup(users, routines);
    }

    /**
     * On start, gives existing accounts a newer version of the starter routines, once each.
     * A failure is logged, not fatal: the API is more important, and the next start retries.
     */
    @Bean
    ApplicationRunner starterRoutineUpgrade(
            StarterRoutineSetup starterRoutines,
            TransactionRunner transactions,
            @Value("${app.starter-routines:true}") boolean starterRoutinesOn) {
        return args -> {
            if (!starterRoutinesOn) {
                return;
            }
            try {
                int changed = starterRoutines.upgradeAll(transactions);
                if (changed > 0) {
                    log.info("Gave {} existing accounts the current starter routines", changed);
                }
            } catch (RuntimeException e) {
                log.error("Couldn't upgrade starter routines; will retry on the next start", e);
            }
        };
    }

    @Bean
    SyncService syncService(
            SyncPorts.Users users,
            SyncPorts.Ledger ledger,
            SyncPorts.Exercises exercises,
            SyncPorts.Routines routines,
            SyncPorts.Workouts workouts,
            SyncPorts.Records records,
            TransactionRunner transactions) {
        return new SyncService(new SyncPorts.Stores(users, ledger, exercises, routines, workouts, records), transactions);
    }

    @Bean
    ChangeFeed changeFeed(
            SyncPorts.Changes changes,
            SyncPorts.Users users,
            SyncPorts.Ledger ledger,
            SyncPorts.Exercises exercises,
            SyncPorts.Routines routines,
            SyncPorts.Workouts workouts,
            SyncPorts.Records records,
            TransactionRunner transactions) {
        return new ChangeFeed(changes, new SyncPorts.Stores(users, ledger, exercises, routines, workouts, records), transactions);
    }

    @Bean
    ExerciseCatalog exerciseCatalog(SyncPorts.Exercises exercises, TransactionRunner transactions) {
        return new ExerciseCatalog(exercises, transactions);
    }

    @Bean
    IdempotentRequests idempotentRequests(IdempotentRequests.Store store, Clock clock) {
        return new IdempotentRequests(store, clock);
    }
}
