package dev.mcpforge.ai;

import com.fasterxml.jackson.databind.JsonNode;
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
@Table(name = "ai_generations")
public class AiGeneration {

    public static final int MAX_INPUT_CHARS = 20_000;

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private UUID id;

    @Column(name = "organization_id", nullable = false)
    private UUID organizationId;

    @Column(name = "project_id")
    private UUID projectId;

    @Column(name = "user_id")
    private UUID userId;

    @Column(nullable = false, length = 30)
    private String kind;

    @Column(nullable = false, length = 30)
    private String provider;

    @Column(nullable = false, length = 120)
    private String model;

    @Column(nullable = false)
    private String input;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(nullable = false, columnDefinition = "jsonb")
    private JsonNode output;

    @Column(nullable = false, length = 20)
    private String status;

    private String error;

    @Column(name = "input_tokens")
    private Integer inputTokens;

    @Column(name = "output_tokens")
    private Integer outputTokens;

    @Column(name = "duration_ms", nullable = false)
    private int durationMs;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    protected AiGeneration() {
    }

    public AiGeneration(UUID organizationId, UUID projectId, UUID userId, String kind, String provider, String model,
                        String input, JsonNode output, String status, String error, Integer inputTokens,
                        Integer outputTokens, int durationMs) {
        this.organizationId = organizationId;
        this.projectId = projectId;
        this.userId = userId;
        this.kind = truncate(kind, 30);
        this.provider = truncate(provider == null ? "unknown" : provider, 30);
        this.model = truncate(model == null ? "unknown" : model, 120);
        this.input = truncate(input == null ? "" : input, MAX_INPUT_CHARS);
        this.output = output;
        this.status = status;
        this.error = error;
        this.inputTokens = inputTokens;
        this.outputTokens = outputTokens;
        this.durationMs = durationMs;
    }

    @PrePersist
    void onCreate() {
        if (createdAt == null) {
            createdAt = Instant.now();
        }
    }

    private static String truncate(String value, int max) {
        return value == null || value.length() <= max ? value : value.substring(0, max);
    }

    public UUID getId() {
        return id;
    }

    public UUID getOrganizationId() {
        return organizationId;
    }

    public UUID getProjectId() {
        return projectId;
    }

    public String getKind() {
        return kind;
    }

    public String getProvider() {
        return provider;
    }

    public String getModel() {
        return model;
    }

    public String getInput() {
        return input;
    }

    public String getStatus() {
        return status;
    }

    public int getDurationMs() {
        return durationMs;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }
}
