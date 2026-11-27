package dev.mcpforge.version;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.PrePersist;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

/** An immutable generated server: manifest snapshot, lint report, file index and zip artifact. */
@Entity
@Table(name = "server_versions")
public class ServerVersion {

    public enum Status { GENERATED, APPROVED, REJECTED, SUPERSEDED }

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private UUID id;

    @Column(name = "project_id", nullable = false)
    private UUID projectId;

    @Column(name = "version_number", nullable = false)
    private int versionNumber;

    @Column(nullable = false, length = 40)
    private String semver;

    @Column(nullable = false, length = 20)
    private String language;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(nullable = false, columnDefinition = "jsonb")
    private ObjectNode manifest;

    @Column(name = "manifest_hash", nullable = false, length = 64)
    private String manifestHash;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "lint_report", nullable = false, columnDefinition = "jsonb")
    private JsonNode lintReport;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "file_index", nullable = false, columnDefinition = "jsonb")
    private JsonNode fileIndex;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(nullable = false, columnDefinition = "jsonb")
    private JsonNode summary;

    /** Loaded with the entity; listings use {@link VersionRow} projections that skip it. */
    @Column(nullable = false, updatable = false)
    private byte[] artifact;

    @Column(name = "artifact_size", nullable = false)
    private int artifactSize;

    @Column(name = "tool_count", nullable = false)
    private int toolCount;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private Status status = Status.GENERATED;

    private String changelog;

    @Column(name = "approved_by")
    private UUID approvedBy;

    @Column(name = "approved_at")
    private Instant approvedAt;

    @Column(name = "approval_note")
    private String approvalNote;

    @Column(name = "created_by")
    private UUID createdBy;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    protected ServerVersion() {
    }

    public ServerVersion(UUID projectId, int versionNumber, String semver, String language, ObjectNode manifest,
                         String manifestHash, JsonNode lintReport, JsonNode fileIndex, JsonNode summary,
                         byte[] artifact, int toolCount, String changelog, UUID createdBy) {
        this.projectId = projectId;
        this.versionNumber = versionNumber;
        this.semver = semver;
        this.language = language;
        this.manifest = manifest;
        this.manifestHash = manifestHash;
        this.lintReport = lintReport;
        this.fileIndex = fileIndex;
        this.summary = summary;
        this.artifact = artifact;
        this.artifactSize = artifact.length;
        this.toolCount = toolCount;
        this.changelog = changelog;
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

    public UUID getProjectId() {
        return projectId;
    }

    public int getVersionNumber() {
        return versionNumber;
    }

    public String getSemver() {
        return semver;
    }

    public String getLanguage() {
        return language;
    }

    public ObjectNode getManifest() {
        return manifest;
    }

    public String getManifestHash() {
        return manifestHash;
    }

    public JsonNode getLintReport() {
        return lintReport;
    }

    public JsonNode getFileIndex() {
        return fileIndex;
    }

    public JsonNode getSummary() {
        return summary;
    }

    public byte[] getArtifact() {
        return artifact;
    }

    public int getArtifactSize() {
        return artifactSize;
    }

    public int getToolCount() {
        return toolCount;
    }

    public Status getStatus() {
        return status;
    }

    public void setStatus(Status status) {
        this.status = status;
    }

    public String getChangelog() {
        return changelog;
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

    public void review(Status newStatus, UUID by, Instant at, String note) {
        this.status = newStatus;
        this.approvedBy = by;
        this.approvedAt = at;
        this.approvalNote = note;
    }

    public UUID getCreatedBy() {
        return createdBy;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }
}
