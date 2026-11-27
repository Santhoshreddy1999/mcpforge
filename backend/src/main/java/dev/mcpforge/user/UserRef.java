package dev.mcpforge.user;

import java.util.UUID;

public record UserRef(UUID id, String displayName, String email) {

    public static UserRef of(User user) {
        return user == null ? null : new UserRef(user.getId(), user.getDisplayName(), user.getEmail());
    }
}
