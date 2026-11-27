package dev.mcpforge.environment;

import dev.mcpforge.common.persistence.BaseEntity;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Table;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

/** Non-secret environment variables of one project environment (e.g. development, production). */
@Entity
@Table(name = "project_environments")
public class ProjectEnvironment extends BaseEntity {

    @Column(name = "project_id", nullable = false)
    private UUID projectId;

    @Column(nullable = false, length = 40)
    private String name;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(nullable = false, columnDefinition = "jsonb")
    private Map<String, String> variables = new LinkedHashMap<>();

    protected ProjectEnvironment() {
    }

    public ProjectEnvironment(UUID projectId, String name) {
        this.projectId = projectId;
        this.name = name;
    }

    public UUID getProjectId() {
        return projectId;
    }

    public String getName() {
        return name;
    }

    public Map<String, String> getVariables() {
        return variables;
    }

    public void setVariables(Map<String, String> variables) {
        this.variables = new LinkedHashMap<>(variables);
    }
}
