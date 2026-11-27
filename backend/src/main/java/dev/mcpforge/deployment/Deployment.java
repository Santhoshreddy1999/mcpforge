package dev.mcpforge.deployment;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.mcpforge.common.persistence.BaseEntity;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

@Entity
@Table(name = "deployments")
public class Deployment extends BaseEntity {

    public enum Status { PENDING, BUILDING, DEPLOYING, RUNNING, ARTIFACTS_READY, FAILED, STOPPED, SUPERSEDED }

    @Column(name = "project_id", nullable = false)
    private UUID projectId;

    @Column(name = "server_id")
    private UUID serverId;

    @Column(name = "version_id", nullable = false)
    private UUID versionId;

    @Column(nullable = false, length = 20)
    private String target;

    @Column(nullable = false, length = 40)
    private String environment;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private Status status = Status.PENDING;

    @Column(name = "image_ref", length = 300)
    private String imageRef;

    @Column(name = "endpoint_url", length = 500)
    private String endpointUrl;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(nullable = false, columnDefinition = "jsonb")
    private ObjectNode config;

    @Column(nullable = false)
    private String log = "";

    private String error;

    @Column(name = "requested_by")
    private UUID requestedBy;

    @Column(name = "started_at")
    private Instant startedAt;

    @Column(name = "finished_at")
    private Instant finishedAt;

    private byte[] artifact;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "artifact_index", nullable = false, columnDefinition = "jsonb")
    private JsonNode artifactIndex;

    protected Deployment() {
    }

    public Deployment(UUID projectId, UUID versionId, String target, String environment, ObjectNode config,
                      JsonNode emptyIndex, UUID requestedBy) {
        this.projectId = projectId;
        this.versionId = versionId;
        this.target = target;
        this.environment = environment;
        this.config = config;
        this.artifactIndex = emptyIndex;
        this.requestedBy = requestedBy;
    }

    public void appendLog(String line) {
        String next = log.isEmpty() ? line : log + "\n" + line;
        log = next.length() > 200_000 ? next.substring(next.length() - 200_000) : next;
    }

    public UUID getProjectId() {
        return projectId;
    }

    public UUID getServerId() {
        return serverId;
    }

    public void setServerId(UUID serverId) {
        this.serverId = serverId;
    }

    public UUID getVersionId() {
        return versionId;
    }

    public String getTarget() {
        return target;
    }

    public String getEnvironment() {
        return environment;
    }

    public Status getStatus() {
        return status;
    }

    public void setStatus(Status status) {
        this.status = status;
    }

    public String getImageRef() {
        return imageRef;
    }

    public void setImageRef(String imageRef) {
        this.imageRef = imageRef;
    }

    public String getEndpointUrl() {
        return endpointUrl;
    }

    public void setEndpointUrl(String endpointUrl) {
        this.endpointUrl = endpointUrl == null || endpointUrl.length() <= 500 ? endpointUrl : endpointUrl.substring(0, 500);
    }

    public ObjectNode getConfig() {
        return config;
    }

    public String getLog() {
        return log;
    }

    public String getError() {
        return error;
    }

    public void setError(String error) {
        this.error = error;
    }

    public UUID getRequestedBy() {
        return requestedBy;
    }

    public Instant getStartedAt() {
        return startedAt;
    }

    public void setStartedAt(Instant startedAt) {
        this.startedAt = startedAt;
    }

    public Instant getFinishedAt() {
        return finishedAt;
    }

    public void setFinishedAt(Instant finishedAt) {
        this.finishedAt = finishedAt;
    }

    public byte[] getArtifact() {
        return artifact;
    }

    public JsonNode getArtifactIndex() {
        return artifactIndex;
    }

    public void storeArtifact(byte[] zip, JsonNode index) {
        this.artifact = zip;
        this.artifactIndex = index;
    }
}
