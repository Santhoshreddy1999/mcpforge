package dev.mcpforge.config;

import java.time.Duration;
import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.util.unit.DataSize;

/**
 * Typed view of the {@code mcpforge.*} configuration tree. Every value is bound from an
 * environment variable in {@code application.yml}; see the README configuration table.
 */
@ConfigurationProperties(prefix = "mcpforge")
public record McpforgeProperties(
        Security security,
        List<String> corsOrigins,
        boolean registrationEnabled,
        boolean demoSeed,
        boolean allowPrivateNetworks,
        InternalService generator,
        InternalService runtime,
        String telemetryUrl,
        DataSize maxRequestSize,
        DataSize maxManifestSize,
        int executionRetentionDays,
        RateLimit rateLimit,
        GitHub github,
        Jobs jobs) {

    public record Security(
            String jwtSecret,
            String encryptionKey,
            int bcryptStrength,
            Duration accessTokenTtl,
            Duration refreshTokenTtl,
            int maxFailedLogins,
            Duration lockDuration) {
    }

    public record InternalService(String url, String token, Duration connectTimeout, Duration readTimeout) {
    }

    public record RateLimit(boolean enabled, int generalPerMinute, int authPerMinute, int aiPerMinute, String keyPrefix) {
    }

    public record GitHub(String apiUrl) {
    }

    public record Jobs(boolean enabled) {
    }
}
