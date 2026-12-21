package dev.ifenna.workouttracker.config;

import dev.ifenna.workouttracker.adapter.security.AuthProperties;
import dev.ifenna.workouttracker.application.auth.AccessTokenIssuer;
import dev.ifenna.workouttracker.application.auth.AuthService;
import dev.ifenna.workouttracker.application.auth.PasswordHasher;
import dev.ifenna.workouttracker.application.auth.RefreshTokenStore;
import dev.ifenna.workouttracker.application.auth.UserStore;
import dev.ifenna.workouttracker.application.common.TransactionRunner;
import java.time.Clock;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** Creates the framework-free use cases as Spring beans. The only place they meet Spring. */
@Configuration
class ApplicationConfig {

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
            AuthProperties properties) {
        return new AuthService(
                users, refreshTokens, hasher, accessTokens, transactions, clock, properties.refreshTokenLifetime());
    }
}
