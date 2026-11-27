package dev.mcpforge.project;

import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.mcpforge.common.persistence.BaseEntity;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Table;
import jakarta.persistence.Version;
import java.time.Instant;
import java.util.UUID;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

@Entity
@Table(name = "projects")
public class Project extends BaseEntity {

    public enum Status { DRAFT, ACTIVE, ARCHIVED }

    @Column(name = "organization_id", nullable = false)
    private UUID organizationId;

    @Column(nullable = false, length = 120)
    private String name;

    @Column(nullable = false, length = 64)
    private String slug;

    @Column(nullable = false)
    private String description = "";

    @Column(length = 120)
    private String domain;

    @Column(nullable = false, length = 20)
    private String language = "python";

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private Status status = Status.DRAFT;

    @Column(name = "template_id", length = 64)
    private String templateId;

    /** Manifest sections without their own tables; see {@code ProjectSettings}. */
    @JdbcTypeCode(SqlTypes.JSON)
    @Column(nullable = false, columnDefinition = "jsonb")
    private ObjectNode settings;

    /** Optimistic lock exposed as {@code ProjectDetail.version}; bumped whenever the manifest changes. */
    @Version
    @Column(nullable = false)
    private int version;

    @Column(name = "created_by")
    private UUID createdBy;

    @Column(name = "archived_at")
    private Instant archivedAt;

    protected Project() {
    }

    public Project(UUID organizationId, String name, String slug, ObjectNode settings, UUID createdBy) {
        this.organizationId = organizationId;
        this.name = name;
        this.slug = slug;
        this.settings = settings;
        this.createdBy = createdBy;
    }

    public UUID getOrganizationId() {
        return organizationId;
    }

    public String getName() {
        return name;
    }

    public void setName(String name) {
        this.name = name;
    }

    public String getSlug() {
        return slug;
    }

    public void setSlug(String slug) {
        this.slug = slug;
    }

    public String getDescription() {
        return description;
    }

    public void setDescription(String description) {
        this.description = description == null ? "" : description;
    }

    public String getDomain() {
        return domain;
    }

    public void setDomain(String domain) {
        this.domain = domain == null || domain.isBlank() ? null : domain;
    }

    public String getLanguage() {
        return language;
    }

    public void setLanguage(String language) {
        this.language = language;
    }

    public Status getStatus() {
        return status;
    }

    public void setStatus(Status status) {
        this.status = status;
        this.archivedAt = status == Status.ARCHIVED ? (archivedAt == null ? Instant.now() : archivedAt) : null;
    }

    public String getTemplateId() {
        return templateId;
    }

    public void setTemplateId(String templateId) {
        this.templateId = templateId;
    }

    public ObjectNode getSettings() {
        return settings;
    }

    public void setSettings(ObjectNode settings) {
        this.settings = settings;
    }

    public int getVersion() {
        return version;
    }

    public UUID getCreatedBy() {
        return createdBy;
    }

    public Instant getArchivedAt() {
        return archivedAt;
    }
}
