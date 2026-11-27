package dev.mcpforge.version;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.mcpforge.common.json.Json;
import dev.mcpforge.user.UserRef;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

public final class VersionDtos {

    private VersionDtos() {
    }

    public record LintSummary(int errors, int warnings) {

        static LintSummary of(JsonNode lint) {
            return new LintSummary(lint == null ? 0 : lint.path("errors").asInt(0),
                    lint == null ? 0 : lint.path("warnings").asInt(0));
        }
    }

    public record ServerVersionDto(UUID id, UUID projectId, int versionNumber, String semver, String language,
                                   String manifestHash, ServerVersion.Status status, int toolCount, int fileCount,
                                   int artifactSize, JsonNode excludedTools, LintSummary lintSummary,
                                   String changelog, UserRef createdBy, Instant createdAt, UserRef approvedBy,
                                   Instant approvedAt, String approvalNote) {

        static ServerVersionDto of(VersionRow v, java.util.Map<UUID, UserRef> refs) {
            JsonNode excluded = v.summary() == null ? null : v.summary().get("excludedTools");
            return new ServerVersionDto(v.id(), v.projectId(), v.versionNumber(), v.semver(), v.language(),
                    v.manifestHash(), v.status(), v.toolCount(), v.fileIndex() == null ? 0 : v.fileIndex().size(),
                    v.artifactSize(), excluded != null && excluded.isArray() ? excluded : Json.array(),
                    LintSummary.of(v.lintReport()), v.changelog(), refs.get(v.createdBy()), v.createdAt(),
                    refs.get(v.approvedBy()), v.approvedAt(), v.approvalNote());
        }
    }

    public record ServerVersionDetail(UUID id, UUID projectId, int versionNumber, String semver, String language,
                                      String manifestHash, ServerVersion.Status status, int toolCount,
                                      int fileCount, int artifactSize, JsonNode excludedTools,
                                      LintSummary lintSummary, String changelog, UserRef createdBy,
                                      Instant createdAt, UserRef approvedBy, Instant approvedAt,
                                      String approvalNote, ObjectNode manifest, JsonNode lint, JsonNode files) {

        static ServerVersionDetail of(ServerVersionDto v, ObjectNode manifest, JsonNode lint, JsonNode files) {
            return new ServerVersionDetail(v.id(), v.projectId(), v.versionNumber(), v.semver(), v.language(),
                    v.manifestHash(), v.status(), v.toolCount(), v.fileCount(), v.artifactSize(), v.excludedTools(),
                    v.lintSummary(), v.changelog(), v.createdBy(), v.createdAt(), v.approvedBy(), v.approvedAt(),
                    v.approvalNote(), manifest, lint, files);
        }
    }

    public record GeneratedFile(String path, String content, int size, String language) {
    }

    public record DiffResponse(List<VersionDiff.FileChange> files) {
    }

    public record GenerateRequest(@Size(max = 10_000) String changelog, @Size(max = 40) String semver) {
    }

    public record PreviewRequest(JsonNode manifest) {
    }

    public record ReviewRequest(@Size(max = 2000) String note) {
    }

    public record Download(String fileName, byte[] content) {
    }
}
