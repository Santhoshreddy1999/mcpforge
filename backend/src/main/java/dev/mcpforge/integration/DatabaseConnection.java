package dev.mcpforge.integration;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.PrePersist;
import jakarta.persistence.PreUpdate;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

/** Queryable projection of a database integration plus its latest introspection snapshot. */
@Entity
@Table(name = "database_connections")
public class DatabaseConnection {

    @Id
    @Column(name = "integration_id")
    private UUID integrationId;

    @Column(nullable = false, length = 20)
    private String engine;

    @Column(name = "database_name", length = 128)
    private String databaseName;

    @Column(name = "default_schema", length = 63)
    private String defaultSchema;

    @Column(name = "read_only", nullable = false)
    private boolean readOnly = true;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "schema_snapshot", columnDefinition = "jsonb")
    private JsonNode schemaSnapshot;

    @Column(name = "introspected_at")
    private Instant introspectedAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    protected DatabaseConnection() {
    }

    public DatabaseConnection(UUID integrationId) {
        this.integrationId = integrationId;
    }

    @PrePersist
    @PreUpdate
    void touch() {
        updatedAt = Instant.now();
    }

    public void update(String engine, String databaseName, String defaultSchema, boolean readOnly) {
        this.engine = engine;
        this.databaseName = databaseName;
        this.defaultSchema = defaultSchema;
        this.readOnly = readOnly;
    }

    public void storeSnapshot(JsonNode snapshot, Instant at) {
        this.schemaSnapshot = snapshot;
        this.introspectedAt = at;
    }

    public UUID getIntegrationId() {
        return integrationId;
    }

    public String getEngine() {
        return engine;
    }

    public JsonNode getSchemaSnapshot() {
        return schemaSnapshot;
    }

    public Instant getIntrospectedAt() {
        return introspectedAt;
    }
}
