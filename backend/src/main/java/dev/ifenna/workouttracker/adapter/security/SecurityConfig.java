package dev.ifenna.workouttracker.adapter.security;

import com.nimbusds.jose.jwk.source.ImmutableSecret;
import dev.ifenna.workouttracker.adapter.web.Problems;
import dev.ifenna.workouttracker.application.common.RateLimiter;
import java.time.Clock;
import java.util.List;
import javax.crypto.SecretKey;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpStatus;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtEncoder;
import org.springframework.security.oauth2.jwt.JwtValidators;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;
import org.springframework.security.oauth2.jwt.NimbusJwtEncoder;
import org.springframework.security.web.AuthenticationEntryPoint;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;
import org.springframework.web.filter.CorsFilter;

/**
 * Stateless bearer-token security. Tokens travel in the Authorization header, never in
 * cookies, so cross-site request forgery doesn't apply and CSRF protection is off.
 */
@Configuration
@EnableConfigurationProperties({AuthProperties.class, RateLimitProperties.class})
class SecurityConfig {

    static final String ISSUER = "workout-tracker";

    @Bean
    SecurityFilterChain securityFilterChain(HttpSecurity http, Problems problems, RateLimitProperties limits, Clock clock)
            throws Exception {
        var rateLimit = new AuthRateLimitFilter(
                new ClientAddress(limits.clientIpHeader(), limits.trustedProxyHops()),
                new RateLimiter(limits.signInPerAddress(), clock, limits.maxTrackedKeys()),
                new RateLimiter(limits.refreshPerAddress(), clock, limits.maxTrackedKeys()),
                problems);
        AuthenticationEntryPoint unauthorized = (request, response, exception) -> problems.write(
                response, HttpStatus.UNAUTHORIZED, "Unauthorized", "A valid access token is required.");
        http.csrf(AbstractHttpConfigurer::disable)
                .cors(Customizer.withDefaults())
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .authorizeHttpRequests(requests -> requests
                        .requestMatchers("/api/v1/health", "/healthz", "/api/v1/auth/**", "/error").permitAll()
                        .anyRequest().authenticated())
                .oauth2ResourceServer(server -> server
                        .jwt(Customizer.withDefaults())
                        .authenticationEntryPoint(unauthorized))
                .exceptionHandling(handling -> handling.authenticationEntryPoint(unauthorized))
                .addFilterAfter(rateLimit, CorsFilter.class);
        return http.build();
    }

    @Bean
    JwtEncoder jwtEncoder(AuthProperties properties) {
        return new NimbusJwtEncoder(new ImmutableSecret<>(key(properties)));
    }

    @Bean
    JwtDecoder jwtDecoder(AuthProperties properties) {
        NimbusJwtDecoder decoder = NimbusJwtDecoder.withSecretKey(key(properties))
                .macAlgorithm(MacAlgorithm.HS256)
                .build();
        decoder.setJwtValidator(JwtValidators.createDefaultWithIssuer(ISSUER));
        return decoder;
    }

    @Bean
    CorsConfigurationSource corsConfigurationSource(AuthProperties properties) {
        CorsConfiguration cors = new CorsConfiguration();
        cors.setAllowedOrigins(properties.allowedOrigins());
        cors.setAllowedMethods(List.of("GET", "POST", "PUT", "DELETE"));
        cors.setAllowedHeaders(List.of("Authorization", "Content-Type", "Idempotency-Key", "If-None-Match"));
        cors.setExposedHeaders(List.of("Retry-After", "Idempotency-Key", "Idempotent-Replayed", "ETag"));
        cors.setMaxAge(86400L);
        UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/api/**", cors);
        return source;
    }

    private static SecretKey key(AuthProperties properties) {
        return new SecretKeySpec(properties.jwtKey(), "HmacSHA256");
    }
}
