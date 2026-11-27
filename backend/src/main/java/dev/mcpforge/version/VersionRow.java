package dev.mcpforge.version;

import com.fasterxml.jackson.databind.JsonNode;
import java.time.Instant;
import java.util.UUID;

/** A server version without manifest and artifact, for listings. */
public record VersionRow(UUID id, UUID projectId, int versionNumber, String semver, String language,
                         String manifestHash, ServerVersion.Status status, int toolCount, JsonNode fileIndex,
                         int artifactSize, JsonNode summary, JsonNode lintReport, String changelog, UUID createdBy,
                         Instant createdAt, UUID approvedBy, Instant approvedAt, String approvalNote) {

    public static VersionRow of(ServerVersion v) {
        return new VersionRow(v.getId(), v.getProjectId(), v.getVersionNumber(), v.getSemver(), v.getLanguage(),
                v.getManifestHash(), v.getStatus(), v.getToolCount(), v.getFileIndex(), v.getArtifactSize(),
                v.getSummary(), v.getLintReport(), v.getChangelog(), v.getCreatedBy(), v.getCreatedAt(),
                v.getApprovedBy(), v.getApprovedAt(), v.getApprovalNote());
    }
}
