package dev.mcpforge.user;

import dev.mcpforge.common.web.ApiPaths;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping(ApiPaths.BASE + "/users/me")
@Tag(name = "Users")
public class UserController {

    public record UpdateProfileRequest(@NotBlank @Size(max = 120) String displayName) {
    }

    public record ChangePasswordRequest(@NotBlank String currentPassword, @NotBlank String newPassword) {

        @Override
        public String toString() {
            return "ChangePasswordRequest[REDACTED]";
        }
    }

    private final UserService users;

    public UserController(UserService users) {
        this.users = users;
    }

    @PatchMapping
    public UserDto update(@Valid @RequestBody UpdateProfileRequest request) {
        return users.updateDisplayName(request.displayName());
    }

    @PostMapping("/password")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void changePassword(@Valid @RequestBody ChangePasswordRequest request) {
        users.changePassword(request.currentPassword(), request.newPassword());
    }
}
