package dev.ifenna.workouttracker.domain.user;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.ifenna.workouttracker.domain.common.InvalidInputException;
import dev.ifenna.workouttracker.domain.common.ValidationError;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class RegistrationTest {

    @Test
    void trimsEmailAndNameButNotPassword() {
        var registration = Registration.of("  Sam@Example.com ", " pass word ", " Sam ");
        assertThat(registration.email()).isEqualTo("Sam@Example.com");
        assertThat(registration.password()).isEqualTo(" pass word ");
        assertThat(registration.displayName()).isEqualTo("Sam");
    }

    @Test
    void reportsEveryProblemAtOnce() {
        assertThatThrownBy(() -> Registration.of(null, "short", " "))
                .isInstanceOfSatisfying(InvalidInputException.class, e -> assertThat(e.errors())
                        .extracting(ValidationError::path)
                        .containsExactly("email", "password", "display_name"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"plain", "a@b", "two@@example.com", "spaces in@example.com"})
    void rejectsMalformedEmails(String email) {
        assertThatThrownBy(() -> Registration.of(email, "long enough", "Sam")).isInstanceOf(InvalidInputException.class);
    }

    @Test
    void countsPasswordLengthInCharactersNotBytes() {
        String eightEmoji = "💪".repeat(8);  // 16 UTF-16 units, 32 UTF-8 bytes
        assertThat(Registration.of("a@b.io", eightEmoji, "Sam").password()).isEqualTo(eightEmoji);
        assertThatThrownBy(() -> Registration.of("a@b.io", "💪".repeat(7), "Sam")).isInstanceOf(InvalidInputException.class);
        assertThatThrownBy(() -> Registration.of("a@b.io", "x".repeat(129), "Sam")).isInstanceOf(InvalidInputException.class);
    }

    @Test
    void neverPrintsThePassword() {
        assertThat(Registration.of("a@b.io", "secret password", "Sam").toString()).doesNotContain("secret");
    }
}
