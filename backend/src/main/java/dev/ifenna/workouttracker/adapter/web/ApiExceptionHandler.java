package dev.ifenna.workouttracker.adapter.web;

import dev.ifenna.workouttracker.application.auth.EmailTakenException;
import dev.ifenna.workouttracker.application.auth.InvalidCredentialsException;
import dev.ifenna.workouttracker.application.auth.TooManyAttemptsException;
import dev.ifenna.workouttracker.application.common.ServiceBusyException;
import dev.ifenna.workouttracker.application.sync.IdempotentRequests;
import dev.ifenna.workouttracker.domain.common.InvalidInputException;
import dev.ifenna.workouttracker.domain.common.ValidationError;
import java.util.List;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.dao.TransientDataAccessException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.ProblemDetail;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.servlet.mvc.method.annotation.ResponseEntityExceptionHandler;

/** Maps exceptions to RFC 9457 problem details. Spring's own exceptions are handled by the base class. */
@RestControllerAdvice
class ApiExceptionHandler extends ResponseEntityExceptionHandler {

    private static final Logger log = LoggerFactory.getLogger(ApiExceptionHandler.class);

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
    ResponseEntity<ProblemDetail> tooManyAttempts(TooManyAttemptsException e) {
        return problem(HttpStatus.TOO_MANY_REQUESTS, "Too many attempts", e.getMessage(), (int) e.retryAfter().toSeconds());
    }

    @ExceptionHandler
    ResponseEntity<ProblemDetail> busy(ServiceBusyException e) {
        return problem(HttpStatus.SERVICE_UNAVAILABLE, "Busy", e.getMessage(), (int) e.retryAfter().toSeconds());
    }

    @ExceptionHandler
    ResponseEntity<ProblemDetail> keyReused(IdempotentRequests.KeyReusedException e) {
        return problem(HttpStatus.UNPROCESSABLE_CONTENT, "Idempotency-Key reused", e.getMessage(), null);
    }

    @ExceptionHandler
    ResponseEntity<ProblemDetail> inProgress(IdempotentRequests.InProgressException e) {
        return problem(HttpStatus.CONFLICT, "Request in progress", e.getMessage(), 2);
    }

    @ExceptionHandler
    ResponseEntity<ProblemDetail> tooLarge(SyncRequestParser.TooLargeException e) {
        return problem(HttpStatus.CONTENT_TOO_LARGE, "Batch too large", e.getMessage(), null);
    }

    /** The database can't be reached, typically while Neon wakes. Retrying is safe. */
    @ExceptionHandler({DataAccessResourceFailureException.class, TransientDataAccessException.class})
    ResponseEntity<ProblemDetail> databaseUnavailable(DataAccessException e) {
        log.warn("Database unavailable: {}", e.getMessage());
        return problem(HttpStatus.SERVICE_UNAVAILABLE, "Database unavailable", "Try again shortly.", 5);
    }

    private static ResponseEntity<ProblemDetail> problem(HttpStatus status, String title, String detail, Integer retryAfter) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(status, detail);
        problem.setTitle(title);
        var response = ResponseEntity.status(status);
        if (retryAfter != null) {
            response.header(HttpHeaders.RETRY_AFTER, retryAfter.toString());
        }
        return response.body(problem);
    }

    @ExceptionHandler
    ProblemDetail emailTaken(EmailTakenException e) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT, e.getMessage());
        problem.setTitle("Email already registered");
        return problem;
    }
}
