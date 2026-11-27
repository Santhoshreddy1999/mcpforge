package dev.mcpforge.project;

import dev.mcpforge.common.errors.ApiException;
import dev.mcpforge.common.security.AuthPrincipal;
import dev.mcpforge.common.security.CurrentPrincipal;
import dev.mcpforge.org.OrgRole;
import dev.mcpforge.org.OrganizationMember;
import dev.mcpforge.org.OrganizationMemberRepository;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;

/**
 * Central authorization for project-scoped endpoints. Projects the caller cannot see at all are
 * reported as 404; visible projects with an insufficient role yield 403.
 */
@Service
public class ProjectAccessService {

    private final ProjectRepository projects;
    private final OrganizationMemberRepository members;
    private final ProjectPermissionRepository permissions;

    public ProjectAccessService(ProjectRepository projects, OrganizationMemberRepository members,
                                ProjectPermissionRepository permissions) {
        this.projects = projects;
        this.members = members;
        this.permissions = permissions;
    }

    public ProjectAccess require(UUID projectId, ProjectRole required) {
        AuthPrincipal principal = CurrentPrincipal.require();
        Project project = projects.findById(projectId).orElseThrow(() -> ApiException.notFound("Project"));
        return check(principal, project, required);
    }

    /** Like {@link #require} but rejects API keys (approvals, key and permission management). */
    public ProjectAccess requireInteractive(UUID projectId, ProjectRole required) {
        ProjectAccess access = require(projectId, required);
        if (!access.principal().isUser()) {
            throw ApiException.interactiveSessionRequired();
        }
        return access;
    }

    public ProjectAccess check(AuthPrincipal principal, Project project, ProjectRole required) {
        ProjectRole role = roleFor(principal, project);
        if (role == null) {
            throw ApiException.notFound("Project");
        }
        if (!role.atLeast(required)) {
            throw ApiException.forbidden(principal.isApiKey()
                    ? "API key scopes do not allow this action (requires " + required + ")"
                    : "Project role " + required + " is required (you have " + role + ")");
        }
        return new ProjectAccess(project, role, principal);
    }

    public ProjectRole roleFor(AuthPrincipal principal, Project project) {
        if (principal.isApiKey()) {
            if (!project.getOrganizationId().equals(principal.apiKeyOrganizationId())) {
                return null;
            }
            if (principal.apiKeyProjectId() != null && !principal.apiKeyProjectId().equals(project.getId())) {
                return null;
            }
            return EffectiveRoles.forScopes(principal.scopes());
        }
        OrgRole orgRole = members.findByOrganizationIdAndUserId(project.getOrganizationId(), principal.userId())
                .map(OrganizationMember::getRole).orElse(null);
        if (orgRole == null) {
            return null;
        }
        ProjectRole grant = permissions.findByProjectIdAndUserId(project.getId(), principal.userId())
                .map(ProjectPermission::getRole).orElse(null);
        return EffectiveRoles.forUser(orgRole, grant);
    }

    /** Batch variant for listings; projects without access map to {@code null}. */
    public Map<UUID, ProjectRole> rolesFor(AuthPrincipal principal, Collection<Project> list) {
        Map<UUID, ProjectRole> roles = new HashMap<>();
        if (list.isEmpty()) {
            return roles;
        }
        if (principal.isApiKey()) {
            list.forEach(p -> roles.put(p.getId(), roleFor(principal, p)));
            return roles;
        }
        Map<UUID, OrgRole> orgRoles = members.findByUserIdOrderByCreatedAtAsc(principal.userId()).stream()
                .collect(Collectors.toMap(OrganizationMember::getOrganizationId, OrganizationMember::getRole));
        Map<UUID, ProjectRole> grants = permissions.findByUserIdAndProjectIdIn(principal.userId(),
                        list.stream().map(Project::getId).toList()).stream()
                .collect(Collectors.toMap(ProjectPermission::getProjectId, ProjectPermission::getRole));
        list.forEach(p -> roles.put(p.getId(),
                EffectiveRoles.forUser(orgRoles.get(p.getOrganizationId()), grants.get(p.getId()))));
        return roles;
    }

    /**
     * Organizations (and optional project restriction) whose projects the caller may list,
     * optionally narrowed to one organization. Unknown or foreign organizations yield 404.
     */
    public Visibility visibility(AuthPrincipal principal, UUID organizationId) {
        if (principal.isApiKey()) {
            if (EffectiveRoles.forScopes(principal.scopes()) == null) {
                throw ApiException.forbidden("API key scopes do not allow reading projects");
            }
            if (organizationId != null && !organizationId.equals(principal.apiKeyOrganizationId())) {
                throw ApiException.notFound("Organization");
            }
            return new Visibility(List.of(principal.apiKeyOrganizationId()), principal.apiKeyProjectId());
        }
        List<UUID> orgIds = members.findByUserIdOrderByCreatedAtAsc(principal.userId()).stream()
                .map(OrganizationMember::getOrganizationId).toList();
        if (organizationId != null) {
            if (!orgIds.contains(organizationId)) {
                throw ApiException.notFound("Organization");
            }
            return new Visibility(List.of(organizationId), null);
        }
        return new Visibility(orgIds, null);
    }

    /** Every project the caller can see, optionally narrowed to one organization. */
    public List<Project> visibleProjects(AuthPrincipal principal, UUID organizationId) {
        Visibility visibility = visibility(principal, organizationId);
        if (visibility.isEmpty()) {
            return List.of();
        }
        List<Project> list = projects.findByOrganizationIdIn(visibility.organizationIds());
        if (visibility.projectId() != null) {
            return list.stream().filter(p -> p.getId().equals(visibility.projectId())).toList();
        }
        return list;
    }
}
