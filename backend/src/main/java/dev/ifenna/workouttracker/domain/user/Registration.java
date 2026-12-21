package dev.ifenna.workouttracker.domain.user;

import dev.ifenna.workouttracker.domain.common.InvalidInputException;
import dev.ifenna.workouttracker.domain.common.Text;
import dev.ifenna.workouttracker.domain.common.ValidationError;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;

/** A validated sign-up. Mirrors the users table's check constraints. */
public record Registration(String email, String password, String displayName) {

    public static final int MIN_PASSWORD_LENGTH = 8;
    public static final int MAX_PASSWORD_LENGTH = 128;

    private static final Pattern EMAIL = Pattern.compile("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$");

    /**
     * Trims the email and display name; the password is kept exactly as typed.
     *
     * @throws InvalidInputException listing every problem
     */
    public static Registration of(String email, String password, String displayName) {
        List<ValidationError> errors = new ArrayList<>();

        String cleanEmail = email == null ? "" : email.strip();
        if (cleanEmail.isEmpty()) {
            errors.add(new ValidationError("email", "is required"));
        } else if (cleanEmail.length() > 254 || !EMAIL.matcher(cleanEmail).matches()) {
            errors.add(new ValidationError("email", "must be an email address"));
        }

        if (password == null || password.isEmpty()) {
            errors.add(new ValidationError("password", "is required"));
        } else if (Text.length(password) < MIN_PASSWORD_LENGTH || Text.length(password) > MAX_PASSWORD_LENGTH) {
            errors.add(new ValidationError(
                    "password", "must be " + MIN_PASSWORD_LENGTH + " to " + MAX_PASSWORD_LENGTH + " characters"));
        }

        String cleanName = displayName == null ? "" : displayName.strip();
        if (cleanName.isEmpty()) {
            errors.add(new ValidationError("display_name", "is required"));
        } else if (Text.length(cleanName) > 50) {
            errors.add(new ValidationError("display_name", "must be at most 50 characters"));
        }

        if (!errors.isEmpty()) {
            throw new InvalidInputException(errors);
        }
        return new Registration(cleanEmail, password, cleanName);
    }

    @Override
    public String toString() {
        return "Registration[email=" + email + ", displayName=" + displayName + "]";  // never the password
    }
}
