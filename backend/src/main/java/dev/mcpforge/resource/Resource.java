package dev.mcpforge.resource;

import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.mcpforge.common.persistence.BaseEntity;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Table;
import java.util.UUID;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

@Entity
@Table(name = "resources")
public class Resource extends BaseEntity {

    @Column(name = "project_id", nullable = false)
    private UUID projectId;

    @Column(nullable = false, length = 64)
    private String name;

    @Column(nullable = false, length = 500)
    private String uri;

    @Column(length = 120)
    private String title;

    @Column(nullable = false)
    private String description = "";

    @Column(name = "mime_type", nullable = false, length = 100)
    private String mimeType = "application/json";

    @Column(nullable = false)
    private boolean enabled = true;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(nullable = false, columnDefinition = "jsonb")
    private ObjectNode spec;

    @Column(nullable = false)
    private int position;

    protected Resource() {
    }

    public Resource(UUID projectId) {
        this.projectId = projectId;
    }

    public void applySpec(ObjectNode newSpec) {
        this.spec = newSpec;
        this.name = newSpec.path("name").asText();
        this.uri = newSpec.path("uri").asText();
        this.title = newSpec.hasNonNull("title") ? newSpec.get("title").asText() : null;
        this.description = newSpec.path("description").asText("");
        this.mimeType = newSpec.hasNonNull("mimeType") ? newSpec.get("mimeType").asText() : "application/json";
        if (newSpec.has("enabled") && newSpec.get("enabled").isBoolean()) {
            this.enabled = newSpec.get("enabled").booleanValue();
        }
    }

    public UUID getProjectId() {
        return projectId;
    }

    public String getName() {
        return name;
    }

    public String getUri() {
        return uri;
    }

    public String getTitle() {
        return title;
    }

    public String getDescription() {
        return description;
    }

    public String getMimeType() {
        return mimeType;
    }

    public boolean isEnabled() {
        return enabled;
    }

    public void setEnabled(boolean enabled) {
        this.enabled = enabled;
    }

    public ObjectNode getSpec() {
        return spec;
    }

    public int getPosition() {
        return position;
    }

    public void setPosition(int position) {
        this.position = position;
    }
}
