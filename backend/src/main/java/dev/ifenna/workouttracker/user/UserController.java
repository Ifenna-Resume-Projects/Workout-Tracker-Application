package dev.ifenna.workouttracker.user;

import dev.ifenna.workouttracker.common.security.CurrentUser;
import dev.ifenna.workouttracker.user.dto.UserResponse;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/users")
@Tag(name = "Users")
public class UserController {

    private final UserService userService;

    public UserController(UserService userService) {
        this.userService = userService;
    }

    /** "/me" instead of "/{id}": users can only ever fetch themselves. */
    @GetMapping("/me")
    @Operation(summary = "Get the logged-in user's profile")
    public UserResponse me(@AuthenticationPrincipal Jwt jwt) {   // the verified token
        return userService.getProfile(CurrentUser.id(jwt));
    }
}