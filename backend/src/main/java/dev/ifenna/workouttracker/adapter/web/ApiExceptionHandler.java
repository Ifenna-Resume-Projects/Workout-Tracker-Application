package dev.ifenna.workouttracker.adapter.web;

import dev.ifenna.workouttracker.application.auth.EmailTakenException;
import dev.ifenna.workouttracker.application.auth.InvalidCredentialsException;
import dev.ifenna.workouttracker.domain.common.InvalidInputException;
import dev.ifenna.workouttracker.domain.common.ValidationError;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.servlet.mvc.method.annotation.ResponseEntityExceptionHandler;

/** Maps exceptions to RFC 9457 problem details. Spring's own exceptions are handled by the base class. */
@RestControllerAdvice
class ApiExceptionHandler extends ResponseEntityExceptionHandler {

    @ExceptionHandler
    ProblemDetail invalidInput(InvalidInputException e) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, "The request has invalid values.");
        problem.setTitle("Invalid input");
        List<Map<String, String>> errors = e.errors().stream()
                .map((ValidationError error) -> Map.of("path", error.path(), "message", error.message()))
                .toList();
        problem.setProperty("errors", errors);
        return problem;
    }

    @ExceptionHandler
    ProblemDetail invalidCredentials(InvalidCredentialsException e) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.UNAUTHORIZED, "Wrong email or password, or the session has ended.");
        problem.setTitle("Invalid credentials");
        return problem;
    }

    @ExceptionHandler
    ProblemDetail emailTaken(EmailTakenException e) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT, e.getMessage());
        problem.setTitle("Email already registered");
        return problem;
    }
}
