package dev.mcpforge.project;

import dev.mcpforge.common.security.ApiKeyScopes;
import dev.mcpforge.org.OrgRole;
import java.util.Set;

/** The effective-role rules of the management API, as pure functions. */
public final class EffectiveRoles {

    private EffectiveRoles() {
    }

    /**
     * ADMIN for organization owners and admins; otherwise the explicit grant if one exists;
     * otherwise EDITOR for developers and VIEWER for viewers. {@code null} when the user is not a
     * member of the project's organization (the project is invisible).
     */
    public static ProjectRole forUser(OrgRole orgRole, ProjectRole explicitGrant) {
        if (orgRole == null) {
            return null;
        }
        if (orgRole == OrgRole.OWNER || orgRole == OrgRole.ADMIN) {
            return ProjectRole.ADMIN;
        }
        if (explicitGrant != null) {
            return explicitGrant;
        }
        return orgRole == OrgRole.DEVELOPER ? ProjectRole.EDITOR : ProjectRole.VIEWER;
    }

    /**
     * Role ceiling granted by API key scopes: {@code *} = ADMIN, {@code projects:write} = EDITOR,
     * {@code servers:operate} = OPERATOR, {@code projects:read} = VIEWER. {@code ingest} grants no
     * project access beyond the ingest endpoint. Interactive-only actions stay unavailable.
     */
    public static ProjectRole forScopes(Set<String> scopes) {
        ProjectRole role = null;
        if (scopes.contains(ApiKeyScopes.PROJECTS_READ)) {
            role = ProjectRole.max(role, ProjectRole.VIEWER);
        }
        if (scopes.contains(ApiKeyScopes.SERVERS_OPERATE)) {
            role = ProjectRole.max(role, ProjectRole.OPERATOR);
        }
        if (scopes.contains(ApiKeyScopes.PROJECTS_WRITE)) {
            role = ProjectRole.max(role, ProjectRole.EDITOR);
        }
        if (scopes.contains(ApiKeyScopes.ALL)) {
            role = ProjectRole.ADMIN;
        }
        return role;
    }
}
