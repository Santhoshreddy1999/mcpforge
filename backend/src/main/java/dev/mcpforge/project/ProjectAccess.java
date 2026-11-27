package dev.mcpforge.project;

import dev.mcpforge.common.security.AuthPrincipal;
import java.util.UUID;

/** Result of a successful access check: the project, the caller's effective role and the caller. */
public record ProjectAccess(Project project, ProjectRole role, AuthPrincipal principal) {

    public UUID projectId() {
        return project.getId();
    }

    public UUID organizationId() {
        return project.getOrganizationId();
    }
}
