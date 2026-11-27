package dev.mcpforge.tool;

import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.mcpforge.common.persistence.BaseEntity;
import jakarta.persistence.Column;
import jakarta.persistence.Convert;
import jakarta.persistence.Entity;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

/**
 * A tool of a project. {@code spec} holds the manifest object without {@code approval}; the
 * approval state lives in the columns and is merged back when the spec is rendered.
 */
@Entity
@Table(name = "tools")
public class Tool extends BaseEntity {

    @Column(name = "project_id", nullable = false)
    private UUID projectId;

    @Column(nullable = false, length = 64)
    private String name;

    @Column(length = 120)
    private String title;

    @Column(nullable = false)
    private String description;

    @Column(nullable = false)
    private boolean enabled = true;

    @Column(nullable = false, length = 20)
    private String operation = "read";

    @Convert(converter = ApprovalStatusConverter.class)
    @Column(name = "approval_status", nullable = false, length = 20)
    private ApprovalStatus approvalStatus = ApprovalStatus.NOT_REQUIRED;

    @Column(name = "approved_by")
    private UUID approvedBy;

    @Column(name = "approved_at")
    private Instant approvedAt;

    @Column(name = "approval_note")
    private String approvalNote;

    @Column(name = "handler_type", nullable = false, length = 20)
    private String handlerType;

    @Column(name = "integration_key", length = 64)
    private String integrationKey;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(nullable = false, columnDefinition = "jsonb")
    private ObjectNode spec;

    @Column(nullable = false, length = 40)
    private String version = "1.0.0";

    @Column(nullable = false)
    private int revision = 1;

    @Column(nullable = false)
    private int position;

    @Column(name = "created_by")
    private UUID createdBy;

    protected Tool() {
    }

    public Tool(UUID projectId, UUID createdBy) {
        this.projectId = projectId;
        this.createdBy = createdBy;
    }

    public UUID getProjectId() {
        return projectId;
    }

    public String getName() {
        return name;
    }

    public String getTitle() {
        return title;
    }

    public String getDescription() {
        return description;
    }

    public boolean isEnabled() {
        return enabled;
    }

    public void setEnabled(boolean enabled) {
        this.enabled = enabled;
    }

    public String getOperation() {
        return operation;
    }

    public ApprovalStatus getApprovalStatus() {
        return approvalStatus;
    }

    public UUID getApprovedBy() {
        return approvedBy;
    }

    public Instant getApprovedAt() {
        return approvedAt;
    }

    public String getApprovalNote() {
        return approvalNote;
    }

    public void setApproval(ApprovalStatus status, UUID by, Instant at, String note) {
        this.approvalStatus = status;
        this.approvedBy = by;
        this.approvedAt = at;
        this.approvalNote = note;
    }

    public String getHandlerType() {
        return handlerType;
    }

    public String getIntegrationKey() {
        return integrationKey;
    }

    public ObjectNode getSpec() {
        return spec;
    }

    /** Replaces the spec and refreshes the denormalized columns derived from it. */
    public void applySpec(ObjectNode newSpec) {
        this.spec = newSpec;
        this.name = newSpec.path("name").asText();
        this.title = newSpec.hasNonNull("title") ? newSpec.get("title").asText() : null;
        this.description = newSpec.path("description").asText("");
        this.operation = newSpec.path("operation").asText("read");
        this.handlerType = newSpec.path("handler").path("type").asText("static");
        this.integrationKey = newSpec.path("handler").hasNonNull("integration")
                ? newSpec.path("handler").get("integration").asText() : null;
        this.version = newSpec.hasNonNull("version") ? newSpec.get("version").asText() : "1.0.0";
        if (newSpec.has("enabled") && newSpec.get("enabled").isBoolean()) {
            this.enabled = newSpec.get("enabled").booleanValue();
        }
    }

    public String getVersion() {
        return version;
    }

    public int getRevision() {
        return revision;
    }

    public void setRevision(int revision) {
        this.revision = revision;
    }

    public int getPosition() {
        return position;
    }

    public void setPosition(int position) {
        this.position = position;
    }

    public UUID getCreatedBy() {
        return createdBy;
    }

    public boolean isRegistered() {
        return enabled && ("read".equals(operation) || approvalStatus == ApprovalStatus.APPROVED);
    }
}
