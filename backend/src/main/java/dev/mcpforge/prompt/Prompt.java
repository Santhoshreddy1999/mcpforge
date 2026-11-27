package dev.mcpforge.prompt;

import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.mcpforge.common.persistence.BaseEntity;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Table;
import java.util.UUID;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

@Entity
@Table(name = "prompts")
public class Prompt extends BaseEntity {

    @Column(name = "project_id", nullable = false)
    private UUID projectId;

    @Column(nullable = false, length = 64)
    private String name;

    @Column(length = 120)
    private String title;

    @Column(nullable = false)
    private String description = "";

    @Column(nullable = false)
    private boolean enabled = true;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(nullable = false, columnDefinition = "jsonb")
    private ObjectNode spec;

    @Column(nullable = false)
    private int position;

    protected Prompt() {
    }

    public Prompt(UUID projectId) {
        this.projectId = projectId;
    }

    public void applySpec(ObjectNode newSpec) {
        this.spec = newSpec;
        this.name = newSpec.path("name").asText();
        this.title = newSpec.hasNonNull("title") ? newSpec.get("title").asText() : null;
        this.description = newSpec.path("description").asText("");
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
