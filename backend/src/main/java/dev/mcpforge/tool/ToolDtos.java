package dev.mcpforge.tool;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.mcpforge.user.UserRef;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.PositiveOrZero;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

public final class ToolDtos {

    private ToolDtos() {
    }

    public record Approval(ApprovalStatus status, UserRef approvedBy, Instant approvedAt, String note) {
    }

    public record ToolDto(UUID id, UUID projectId, String name, String title, String description, boolean enabled,
                          String operation, Approval approval, boolean registered, String handlerType,
                          String integrationKey, ObjectNode spec, String version, int revision, int position,
                          Instant createdAt, Instant updatedAt) {
    }

    public record ToolRevisionDto(int revision, ObjectNode spec, String changeNote, UserRef createdBy,
                                  Instant createdAt) {
    }

    public record BulkRequest(@NotNull @Size(min = 1, max = 500) List<ObjectNode> tools) {
    }

    public record PatchRequest(Boolean enabled, @PositiveOrZero Integer position) {
    }

    public record DuplicateRequest(@Size(max = 64) String name) {
    }

    public record ReviewRequest(@Size(max = 2000) String note) {
    }

    public record TestRequest(JsonNode arguments, @Size(max = 40) String environment) {
    }
}
