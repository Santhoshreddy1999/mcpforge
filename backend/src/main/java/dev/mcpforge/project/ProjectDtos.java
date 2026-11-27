package dev.mcpforge.project;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

public final class ProjectDtos {

    private ProjectDtos() {
    }

    public record LatestVersion(UUID id, int versionNumber, String semver, String status, Instant createdAt) {
    }

    public record ProjectSummary(UUID id, UUID organizationId, String name, String slug, String description,
                                 String domain, String language, String status, String templateId, long toolCount,
                                 long enabledToolCount, long pendingApprovalCount, long resourceCount,
                                 long promptCount, long integrationCount, String serverStatus,
                                 LatestVersion latestVersion, ProjectRole myRole, Instant createdAt,
                                 Instant updatedAt) {
    }

    public record ProjectDetail(UUID id, UUID organizationId, String name, String slug, String description,
                                String domain, String language, String status, String templateId, long toolCount,
                                long enabledToolCount, long pendingApprovalCount, long resourceCount,
                                long promptCount, long integrationCount, String serverStatus,
                                LatestVersion latestVersion, ProjectRole myRole, Instant createdAt,
                                Instant updatedAt, ObjectNode settings, int version) {
    }

    public record Wizard(
            @Pattern(regexp = "none|postgres|mysql|mongodb|redis") String databaseType,
            @Size(max = 120) String apiIntegration,
            @Pattern(regexp = "none|api_key|oauth2") String authMethod,
            @Pattern(regexp = "local|docker|docker-compose|kubernetes") String deploymentPreference,
            @Size(max = 3) List<@Pattern(regexp = "stdio|streamable-http|sse") String> transports) {
    }

    public record CreateProjectRequest(
            @NotBlank @Size(max = 120) String name,
            @Size(max = 2000) String description,
            @Size(max = 120) String domain,
            @Pattern(regexp = "python|typescript") String language,
            UUID organizationId,
            @Size(max = 64) String templateId,
            JsonNode manifest,
            @Valid Wizard wizard) {
    }

    public record UpdateProjectRequest(
            @Size(min = 1, max = 120) String name,
            @Size(max = 2000) String description,
            @Size(max = 120) String domain,
            @Pattern(regexp = "DRAFT|ACTIVE|ARCHIVED") String status,
            @Pattern(regexp = "python|typescript") String language) {
    }

    public record SettingsRequest(@NotNull ObjectNode settings, Integer expectedVersion) {
    }

    public record CloneRequest(@NotBlank @Size(max = 120) String name) {
    }

    public record ImportRequest(@NotNull JsonNode manifest, UUID organizationId, @Size(max = 120) String name) {
    }

    public record ManifestPutRequest(@NotNull JsonNode manifest, Integer expectedVersion) {
    }

    public record ValidateRequest(JsonNode manifest) {
    }
}
