package dev.mcpforge.version;

import java.time.Instant;
import java.util.UUID;

/** Compact version reference embedded in summaries, servers and deployments. */
public record VersionRef(UUID id, UUID projectId, int versionNumber, String semver, ServerVersion.Status status,
                         Instant createdAt) {
}
