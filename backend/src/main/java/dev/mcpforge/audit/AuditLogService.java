package dev.mcpforge.audit;

import dev.mcpforge.audit.AuditQueries.AuditEventDto;
import dev.mcpforge.audit.AuditQueries.AuditFilter;
import dev.mcpforge.common.errors.ApiException;
import dev.mcpforge.common.pagination.PageQuery;
import dev.mcpforge.common.pagination.PageResponse;
import dev.mcpforge.common.security.AuthPrincipal;
import dev.mcpforge.common.security.CurrentPrincipal;
import dev.mcpforge.org.OrgAccessService;
import dev.mcpforge.org.OrgRole;
import dev.mcpforge.org.OrganizationMember;
import dev.mcpforge.org.OrganizationMemberRepository;
import dev.mcpforge.project.ProjectAccess;
import dev.mcpforge.project.ProjectAccessService;
import dev.mcpforge.project.ProjectRole;
import java.util.Collection;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Audit log browsing: organization admins see their organizations, project admins their project. */
@Service
public class AuditLogService {

    private final AuditQueries queries;
    private final ProjectAccessService projectAccess;
    private final OrgAccessService orgAccess;
    private final OrganizationMemberRepository members;

    public AuditLogService(AuditQueries queries, ProjectAccessService projectAccess, OrgAccessService orgAccess,
                           OrganizationMemberRepository members) {
        this.queries = queries;
        this.projectAccess = projectAccess;
        this.orgAccess = orgAccess;
        this.members = members;
    }

    @Transactional(readOnly = true)
    public PageResponse<AuditEventDto> list(UUID organizationId, UUID projectId, String action, UUID actorId,
                                            Integer page, Integer size) {
        PageQuery query = PageQuery.of(page, size);
        String actionFilter = action == null || action.isBlank() ? null : action.strip();
        if (actionFilter != null && actionFilter.length() > 100) {
            throw ApiException.validation("action", "is too long");
        }
        AuditFilter filter;
        if (projectId != null) {
            ProjectAccess pa = projectAccess.require(projectId, ProjectRole.ADMIN);
            if (organizationId != null && !organizationId.equals(pa.organizationId())) {
                throw ApiException.notFound("Project");
            }
            filter = new AuditFilter(null, List.of(projectId), actionFilter, actorId);
        } else if (organizationId != null) {
            orgAccess.requireRole(organizationId, OrgRole.ADMIN);
            filter = new AuditFilter(List.of(organizationId), null, actionFilter, actorId);
        } else {
            AuthPrincipal principal = CurrentPrincipal.requireUser();
            List<UUID> orgs = members.findByUserIdOrderByCreatedAtAsc(principal.userId()).stream()
                    .filter(m -> m.getRole().atLeast(OrgRole.ADMIN))
                    .map(OrganizationMember::getOrganizationId)
                    .toList();
            if (orgs.isEmpty()) {
                throw ApiException.forbidden("Audit logs require the organization ADMIN role, or the project ADMIN "
                        + "role together with projectId");
            }
            filter = new AuditFilter(orgs, null, actionFilter, actorId);
        }
        long total = queries.count(filter);
        List<AuditEventDto> items = total == 0 ? List.of() : queries.page(filter, query.offset(), query.size());
        return PageResponse.of(items, query, total);
    }

    /** Latest events of the given projects (dashboard activity feed). */
    @Transactional(readOnly = true)
    public List<AuditEventDto> recent(Collection<UUID> projectIds, int limit) {
        if (projectIds.isEmpty()) {
            return List.of();
        }
        return queries.page(new AuditFilter(null, projectIds, null, null), 0, limit);
    }
}
