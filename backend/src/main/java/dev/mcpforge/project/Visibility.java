package dev.mcpforge.project;

import java.util.List;
import java.util.UUID;

/**
 * The set of projects a caller may list: every project of the given organizations, optionally
 * narrowed to a single project for project-bound API keys.
 */
public record Visibility(List<UUID> organizationIds, UUID projectId) {

    public boolean isEmpty() {
        return organizationIds.isEmpty();
    }

    public UUID[] organizationIdArray() {
        return organizationIds.toArray(UUID[]::new);
    }
}
