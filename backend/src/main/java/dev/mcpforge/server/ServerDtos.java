package dev.mcpforge.server;

import dev.mcpforge.common.validation.Patterns;
import dev.mcpforge.version.ServerVersion;
import jakarta.validation.constraints.Pattern;
import java.time.Instant;
import java.util.UUID;

public final class ServerDtos {

    private ServerDtos() {
    }

    public record CurrentVersion(UUID id, int versionNumber, String semver, ServerVersion.Status status) {
    }

    public record ServerDto(UUID id, UUID projectId, String environment, String name, McpServer.Status status,
                            McpServer.Health health, String transport, CurrentVersion currentVersion,
                            String endpointUrl, Instant startedAt, Instant stoppedAt, Instant lastHealthAt,
                            String lastError, Long uptimeSeconds, String isolation) {
    }

    public record StartRequest(@Pattern(regexp = Patterns.ENVIRONMENT) String environment, UUID versionId) {
    }
}
