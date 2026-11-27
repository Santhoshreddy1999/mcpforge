package dev.mcpforge.deployment;

import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Instant;
import java.util.UUID;

/** A deployment without log and artifact, for listings. */
public record DeploymentRow(UUID id, UUID projectId, UUID serverId, UUID versionId, String target,
                            String environment, Deployment.Status status, String imageRef, String endpointUrl,
                            ObjectNode config, String error, UUID requestedBy, Instant startedAt,
                            Instant finishedAt, Instant createdAt) {

    public static DeploymentRow of(Deployment d) {
        return new DeploymentRow(d.getId(), d.getProjectId(), d.getServerId(), d.getVersionId(), d.getTarget(),
                d.getEnvironment(), d.getStatus(), d.getImageRef(), d.getEndpointUrl(), d.getConfig(), d.getError(),
                d.getRequestedBy(), d.getStartedAt(), d.getFinishedAt(), d.getCreatedAt());
    }
}
