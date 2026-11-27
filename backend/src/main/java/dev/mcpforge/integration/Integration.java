package dev.mcpforge.integration;

import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.mcpforge.common.persistence.BaseEntity;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.Set;
import java.util.UUID;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

/** A manifest integration; {@code config} is the full manifest object and never contains secrets. */
@Entity
@Table(name = "integrations")
public class Integration extends BaseEntity {

    public enum Status { UNVERIFIED, OK, ERROR }

    public static final Set<String> DATABASE_TYPES = Set.of("postgres", "mysql", "mongodb", "redis");

    @Column(name = "project_id", nullable = false)
    private UUID projectId;

    @Column(name = "key", nullable = false, length = 64)
    private String key;

    @Column(nullable = false, length = 20)
    private String type;

    @Column(nullable = false, length = 120)
    private String name;

    private String description;

    @Column(name = "read_only", nullable = false)
    private boolean readOnly = true;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(nullable = false, columnDefinition = "jsonb")
    private ObjectNode config;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private Status status = Status.UNVERIFIED;

    @Column(name = "status_message")
    private String statusMessage;

    @Column(name = "last_tested_at")
    private Instant lastTestedAt;

    @Column(nullable = false)
    private int position;

    protected Integration() {
    }

    public Integration(UUID projectId) {
        this.projectId = projectId;
    }

    public void applyConfig(ObjectNode newConfig) {
        this.config = newConfig;
        this.key = newConfig.path("id").asText();
        this.type = newConfig.path("type").asText("rest");
        this.name = newConfig.path("name").asText(key);
        this.description = newConfig.hasNonNull("description") ? newConfig.get("description").asText() : null;
        this.readOnly = !newConfig.has("readOnly") || newConfig.get("readOnly").asBoolean(true);
    }

    public boolean isDatabase() {
        return DATABASE_TYPES.contains(type);
    }

    public UUID getProjectId() {
        return projectId;
    }

    public String getKey() {
        return key;
    }

    public String getType() {
        return type;
    }

    public String getName() {
        return name;
    }

    public String getDescription() {
        return description;
    }

    public boolean isReadOnly() {
        return readOnly;
    }

    public ObjectNode getConfig() {
        return config;
    }

    public Status getStatus() {
        return status;
    }

    public String getStatusMessage() {
        return statusMessage;
    }

    public Instant getLastTestedAt() {
        return lastTestedAt;
    }

    public void recordTest(Status status, String message, Instant at) {
        this.status = status;
        this.statusMessage = message;
        this.lastTestedAt = at;
    }

    public int getPosition() {
        return position;
    }

    public void setPosition(int position) {
        this.position = position;
    }
}
