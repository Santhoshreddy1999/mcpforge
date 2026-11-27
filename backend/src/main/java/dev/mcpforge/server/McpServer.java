package dev.mcpforge.server;

import com.fasterxml.jackson.databind.JsonNode;
import dev.mcpforge.common.persistence.BaseEntity;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.EnumSet;
import java.util.Set;
import java.util.UUID;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

/** One sandbox server per project and environment, supervised by the runtime service. */
@Entity
@Table(name = "mcp_servers")
public class McpServer extends BaseEntity {

    public enum Status {
        STOPPED, BUILDING, STARTING, RUNNING, UNHEALTHY, FAILED, STOPPING;

        public static final Set<Status> ACTIVE = EnumSet.of(BUILDING, STARTING, RUNNING, UNHEALTHY, STOPPING);
    }

    public enum Health { UNKNOWN, HEALTHY, UNHEALTHY }

    @Column(name = "project_id", nullable = false)
    private UUID projectId;

    @Column(nullable = false, length = 40)
    private String environment;

    @Column(nullable = false, length = 120)
    private String name;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private Status status = Status.STOPPED;

    @Column(name = "current_version_id")
    private UUID currentVersionId;

    @Column(nullable = false, length = 20)
    private String transport = "streamable-http";

    @Column(name = "endpoint_url", length = 500)
    private String endpointUrl;

    @Column(name = "internal_url", length = 500)
    private String internalUrl;

    @Column(name = "container_id", length = 100)
    private String containerId;

    @Enumerated(EnumType.STRING)
    @Column(name = "health_status", nullable = false, length = 20)
    private Health health = Health.UNKNOWN;

    @Column(name = "last_health_at")
    private Instant lastHealthAt;

    @Column(name = "last_error")
    private String lastError;

    @Column(name = "started_at")
    private Instant startedAt;

    @Column(name = "stopped_at")
    private Instant stoppedAt;

    @Column(name = "access_key_ciphertext")
    private byte[] accessKeyCiphertext;

    @Column(name = "access_key_nonce")
    private byte[] accessKeyNonce;

    @Column(name = "access_key_version")
    private Integer accessKeyVersion;

    @Column(nullable = false, length = 20)
    private String isolation = "container";

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "resource_usage", columnDefinition = "jsonb")
    private JsonNode resourceUsage;

    protected McpServer() {
    }

    public McpServer(UUID projectId, String environment, String name) {
        this.projectId = projectId;
        this.environment = environment;
        this.name = name;
    }

    public boolean isActive() {
        return Status.ACTIVE.contains(status);
    }

    public UUID getProjectId() {
        return projectId;
    }

    public String getEnvironment() {
        return environment;
    }

    public String getName() {
        return name;
    }

    public void setName(String name) {
        this.name = name;
    }

    public Status getStatus() {
        return status;
    }

    public void setStatus(Status status) {
        this.status = status;
    }

    public UUID getCurrentVersionId() {
        return currentVersionId;
    }

    public void setCurrentVersionId(UUID currentVersionId) {
        this.currentVersionId = currentVersionId;
    }

    public String getTransport() {
        return transport;
    }

    public String getEndpointUrl() {
        return endpointUrl;
    }

    public void setEndpointUrl(String endpointUrl) {
        this.endpointUrl = truncate(endpointUrl, 500);
    }

    public String getInternalUrl() {
        return internalUrl;
    }

    public void setInternalUrl(String internalUrl) {
        this.internalUrl = truncate(internalUrl, 500);
    }

    public String getContainerId() {
        return containerId;
    }

    public void setContainerId(String containerId) {
        this.containerId = truncate(containerId, 100);
    }

    public Health getHealth() {
        return health;
    }

    public void setHealth(Health health) {
        this.health = health;
    }

    public Instant getLastHealthAt() {
        return lastHealthAt;
    }

    public void setLastHealthAt(Instant lastHealthAt) {
        this.lastHealthAt = lastHealthAt;
    }

    public String getLastError() {
        return lastError;
    }

    public void setLastError(String lastError) {
        this.lastError = lastError;
    }

    public Instant getStartedAt() {
        return startedAt;
    }

    public void setStartedAt(Instant startedAt) {
        this.startedAt = startedAt;
    }

    public Instant getStoppedAt() {
        return stoppedAt;
    }

    public void setStoppedAt(Instant stoppedAt) {
        this.stoppedAt = stoppedAt;
    }

    public byte[] getAccessKeyCiphertext() {
        return accessKeyCiphertext;
    }

    public byte[] getAccessKeyNonce() {
        return accessKeyNonce;
    }

    public void setAccessKey(byte[] ciphertext, byte[] nonce, Integer keyVersion) {
        this.accessKeyCiphertext = ciphertext;
        this.accessKeyNonce = nonce;
        this.accessKeyVersion = keyVersion;
    }

    public String getIsolation() {
        return isolation;
    }

    public void setIsolation(String isolation) {
        this.isolation = isolation;
    }

    public JsonNode getResourceUsage() {
        return resourceUsage;
    }

    public void setResourceUsage(JsonNode resourceUsage) {
        this.resourceUsage = resourceUsage;
    }

    private static String truncate(String value, int max) {
        return value == null || value.length() <= max ? value : value.substring(0, max);
    }
}
