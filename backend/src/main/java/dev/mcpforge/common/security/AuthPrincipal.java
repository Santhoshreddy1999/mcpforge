package dev.mcpforge.common.security;

import java.util.Set;
import java.util.UUID;

/**
 * The authenticated caller: an interactive user (JWT) or an API key. API keys carry their
 * organization, optional project binding and scopes; users are resolved against memberships.
 */
public record AuthPrincipal(
        Type type,
        UUID userId,
        String label,
        UUID apiKeyId,
        UUID apiKeyOrganizationId,
        UUID apiKeyProjectId,
        Set<String> scopes) {

    public enum Type { USER, API_KEY }

    public static AuthPrincipal user(UUID userId, String email) {
        return new AuthPrincipal(Type.USER, userId, email, null, null, null, Set.of());
    }

    public static AuthPrincipal apiKey(UUID keyId, String label, UUID organizationId, UUID projectId,
                                       Set<String> scopes) {
        return new AuthPrincipal(Type.API_KEY, null, label, keyId, organizationId, projectId, Set.copyOf(scopes));
    }

    public boolean isUser() {
        return type == Type.USER;
    }

    public boolean isApiKey() {
        return type == Type.API_KEY;
    }

    public boolean hasScope(String scope) {
        return scopes.contains(ApiKeyScopes.ALL) || scopes.contains(scope);
    }

    /** Stable identifier used for rate limiting and playground session ownership. */
    public String key() {
        return isUser() ? "u:" + userId : "k:" + apiKeyId;
    }
}
