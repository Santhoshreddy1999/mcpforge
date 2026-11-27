package dev.mcpforge.apikey;

import com.fasterxml.jackson.annotation.JsonInclude;
import dev.mcpforge.user.UserRef;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

@JsonInclude(JsonInclude.Include.NON_NULL)
public record ApiKeyDto(UUID id, UUID projectId, String name, String prefix, List<String> scopes,
                        boolean systemManaged, Instant lastUsedAt, Instant expiresAt, Instant revokedAt,
                        UserRef createdBy, Instant createdAt, String key) {

    public static ApiKeyDto of(ApiKey k, UserRef createdBy, String rawKey) {
        return new ApiKeyDto(k.getId(), k.getProjectId(), k.getName(), k.getPrefix(), List.copyOf(k.getScopes()),
                k.isSystemManaged(), k.getLastUsedAt(), k.getExpiresAt(), k.getRevokedAt(), createdBy,
                k.getCreatedAt(), rawKey);
    }
}
