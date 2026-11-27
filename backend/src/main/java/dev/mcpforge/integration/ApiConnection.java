package dev.mcpforge.integration;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.PrePersist;
import jakarta.persistence.PreUpdate;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

/** Queryable projection of a REST integration's config. */
@Entity
@Table(name = "api_connections")
public class ApiConnection {

    @Id
    @Column(name = "integration_id")
    private UUID integrationId;

    @Column(name = "base_url", nullable = false, length = 2048)
    private String baseUrl;

    @Column(nullable = false, length = 20)
    private String preset = "generic";

    @Column(name = "auth_type", nullable = false, length = 40)
    private String authType = "none";

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "allowed_hosts", nullable = false, columnDefinition = "jsonb")
    private List<String> allowedHosts = new ArrayList<>();

    @Column(name = "openapi_title", length = 200)
    private String openapiTitle;

    @Column(name = "openapi_version", length = 40)
    private String openapiVersion;

    @Column(name = "openapi_source", length = 2048)
    private String openapiSource;

    @Column(name = "operation_count")
    private Integer operationCount;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    protected ApiConnection() {
    }

    public ApiConnection(UUID integrationId) {
        this.integrationId = integrationId;
    }

    @PrePersist
    @PreUpdate
    void touch() {
        updatedAt = Instant.now();
    }

    public void update(String baseUrl, String preset, String authType, List<String> allowedHosts, String openapiTitle,
                       String openapiVersion, String openapiSource) {
        this.baseUrl = truncate(baseUrl, 2048);
        this.preset = preset;
        this.authType = authType;
        this.allowedHosts = new ArrayList<>(allowedHosts);
        this.openapiTitle = truncate(openapiTitle, 200);
        this.openapiVersion = truncate(openapiVersion, 40);
        this.openapiSource = truncate(openapiSource, 2048);
    }

    public void setOperationCount(Integer operationCount) {
        this.operationCount = operationCount;
    }

    public UUID getIntegrationId() {
        return integrationId;
    }

    public String getBaseUrl() {
        return baseUrl;
    }

    public Integer getOperationCount() {
        return operationCount;
    }

    private static String truncate(String value, int max) {
        return value == null || value.length() <= max ? value : value.substring(0, max);
    }
}
