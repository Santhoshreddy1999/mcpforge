package dev.mcpforge.auth;

import dev.mcpforge.org.OrgRole;
import dev.mcpforge.user.UserDto;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.util.List;
import java.util.UUID;

public final class AuthDtos {

    private AuthDtos() {
    }

    public record RegisterRequest(
            @NotBlank @Email @Size(max = 320) String email,
            @NotBlank String password,
            @NotBlank @Size(max = 120) String displayName,
            @Size(max = 120) String organizationName) {

        @Override
        public String toString() {
            return "RegisterRequest[email=" + email + ", password=[REDACTED]]";
        }
    }

    public record LoginRequest(@NotBlank String email, @NotBlank String password) {

        @Override
        public String toString() {
            return "LoginRequest[email=" + email + ", password=[REDACTED]]";
        }
    }

    public record RefreshRequest(@NotBlank String refreshToken) {

        @Override
        public String toString() {
            return "RefreshRequest[refreshToken=[REDACTED]]";
        }
    }

    public record Membership(UUID organizationId, String organizationName, String organizationSlug, OrgRole role) {
    }

    public record AuthResponse(String accessToken, String refreshToken, String tokenType, long expiresIn,
                               UserDto user, List<Membership> memberships) {

        @Override
        public String toString() {
            return "AuthResponse[user=" + user.id() + "]";
        }
    }

    public record MeResponse(UserDto user, List<Membership> memberships) {
    }
}
