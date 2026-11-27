package dev.mcpforge.deployment;

import com.fasterxml.jackson.databind.JsonNode;
import dev.mcpforge.common.validation.Patterns;
import dev.mcpforge.user.UserRef;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.UUID;

public final class DeploymentDtos {

    private DeploymentDtos() {
    }

    public record VersionSummary(UUID id, int versionNumber, String semver) {
    }

    public record DeploymentDto(UUID id, UUID projectId, String projectName, UUID serverId, VersionSummary version,
                                String target, String environment, Deployment.Status status, String imageRef,
                                String endpointUrl, JsonNode config, String error, UserRef requestedBy,
                                Instant startedAt, Instant finishedAt, Instant createdAt) {
    }

    public record DeploymentDetail(UUID id, UUID projectId, String projectName, UUID serverId,
                                   VersionSummary version, String target, String environment,
                                   Deployment.Status status, String imageRef, String endpointUrl, JsonNode config,
                                   String error, UserRef requestedBy, Instant startedAt, Instant finishedAt,
                                   Instant createdAt, String log, JsonNode artifacts) {

        static DeploymentDetail of(DeploymentDto d, String log, JsonNode artifacts) {
            return new DeploymentDetail(d.id(), d.projectId(), d.projectName(), d.serverId(), d.version(), d.target(),
                    d.environment(), d.status(), d.imageRef(), d.endpointUrl(), d.config(), d.error(),
                    d.requestedBy(), d.startedAt(), d.finishedAt(), d.createdAt(), log, artifacts);
        }
    }

    public record CreateDeploymentRequest(
            @NotNull UUID versionId,
            @NotBlank String target,
            @Pattern(regexp = Patterns.ENVIRONMENT) String environment,
            @Min(1) @Max(50) Integer replicas,
            @Pattern(regexp = "^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$") String namespace,
            @Size(max = 200) @Pattern(regexp = "^[a-z0-9]+(?:[._/:-][a-z0-9]+)*$") String imageRepository) {
    }

    public record Artifact(String fileName, byte[] content) {
    }
}
