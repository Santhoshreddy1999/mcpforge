package dev.mcpforge.user;

import java.time.Instant;
import java.util.UUID;

public record UserDto(UUID id, String email, String displayName, Instant createdAt, Instant lastLoginAt) {

    public static UserDto of(User user) {
        return new UserDto(user.getId(), user.getEmail(), user.getDisplayName(), user.getCreatedAt(),
                user.getLastLoginAt());
    }
}
