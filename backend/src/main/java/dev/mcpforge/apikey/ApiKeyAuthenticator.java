package dev.mcpforge.apikey;

import dev.mcpforge.common.crypto.Hashing;
import dev.mcpforge.common.errors.ApiException;
import dev.mcpforge.common.security.AuthPrincipal;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.stereotype.Component;

/** Resolves {@code mcpf_<8>_<32>} keys to principals; {@code last_used_at} is updated at most once a minute. */
@Component
public class ApiKeyAuthenticator {

    public static final Pattern KEY_PATTERN = Pattern.compile("^(mcpf_[A-Za-z0-9]{8})_([A-Za-z0-9]{32})$");
    private static final Duration TOUCH_INTERVAL = Duration.ofMinutes(1);

    private final ApiKeyRepository keys;
    private final Clock clock;

    public ApiKeyAuthenticator(ApiKeyRepository keys, Clock clock) {
        this.keys = keys;
        this.clock = clock;
    }

    public static boolean looksLikeApiKey(String token) {
        return token != null && token.startsWith("mcpf_");
    }

    public AuthPrincipal authenticate(String rawKey) {
        Matcher matcher = KEY_PATTERN.matcher(rawKey.trim());
        if (!matcher.matches()) {
            throw ApiException.unauthorized("Invalid API key");
        }
        ApiKey key = keys.findByPrefix(matcher.group(1))
                .filter(k -> Hashing.constantTimeEquals(k.getKeyHash(), Hashing.sha256Hex(rawKey.trim())))
                .orElseThrow(() -> ApiException.unauthorized("Invalid API key"));
        Instant now = clock.instant();
        if (!key.isActive(now)) {
            throw ApiException.unauthorized(key.getRevokedAt() != null ? "API key has been revoked" : "API key has expired");
        }
        if (key.getLastUsedAt() == null || key.getLastUsedAt().plus(TOUCH_INTERVAL).isBefore(now)) {
            keys.touchLastUsed(key.getId(), now);
        }
        return AuthPrincipal.apiKey(key.getId(), "API key " + key.getName() + " (" + key.getPrefix() + ")",
                key.getOrganizationId(), key.getProjectId(), Set.copyOf(key.getScopes()));
    }
}
