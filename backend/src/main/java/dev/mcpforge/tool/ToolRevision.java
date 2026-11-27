package dev.mcpforge.tool;

import com.fasterxml.jackson.databind.node.ObjectNode;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.PrePersist;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

@Entity
@Table(name = "tool_revisions")
public class ToolRevision {

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private UUID id;

    @Column(name = "tool_id", nullable = false)
    private UUID toolId;

    @Column(nullable = false)
    private int revision;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(nullable = false, columnDefinition = "jsonb")
    private ObjectNode spec;

    @Column(name = "change_note", length = 500)
    private String changeNote;

    @Column(name = "created_by")
    private UUID createdBy;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    protected ToolRevision() {
    }

    public ToolRevision(UUID toolId, int revision, ObjectNode spec, String changeNote, UUID createdBy) {
        this.toolId = toolId;
        this.revision = revision;
        this.spec = spec;
        this.changeNote = changeNote == null || changeNote.length() <= 500 ? changeNote : changeNote.substring(0, 500);
        this.createdBy = createdBy;
    }

    @PrePersist
    void onCreate() {
        if (createdAt == null) {
            createdAt = Instant.now();
        }
    }

    public UUID getId() {
        return id;
    }

    public UUID getToolId() {
        return toolId;
    }

    public int getRevision() {
        return revision;
    }

    public ObjectNode getSpec() {
        return spec;
    }

    public String getChangeNote() {
        return changeNote;
    }

    public UUID getCreatedBy() {
        return createdBy;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }
}
