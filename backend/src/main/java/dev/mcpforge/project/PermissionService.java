package dev.mcpforge.project;

import dev.mcpforge.audit.AuditRecord;
import dev.mcpforge.audit.AuditService;
import dev.mcpforge.common.errors.ApiException;
import dev.mcpforge.org.OrganizationMemberRepository;
import dev.mcpforge.user.User;
import dev.mcpforge.user.UserRef;
import dev.mcpforge.user.UserRefResolver;
import dev.mcpforge.user.UserRepository;
import jakarta.validation.constraints.NotNull;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Explicit project role grants for organization members. */
@Service
public class PermissionService {

    public record PermissionDto(UUID userId, String email, String displayName, ProjectRole role, UserRef grantedBy,
                                Instant createdAt) {
    }

    public record GrantRequest(@NotNull ProjectRole role) {
    }

    private final ProjectPermissionRepository permissions;
    private final OrganizationMemberRepository members;
    private final UserRepository users;
    private final UserRefResolver userRefs;
    private final ProjectAccessService access;
    private final AuditService audit;

    public PermissionService(ProjectPermissionRepository permissions, OrganizationMemberRepository members,
                             UserRepository users, UserRefResolver userRefs, ProjectAccessService access,
                             AuditService audit) {
        this.permissions = permissions;
        this.members = members;
        this.users = users;
        this.userRefs = userRefs;
        this.access = access;
        this.audit = audit;
    }

    @Transactional(readOnly = true)
    public List<PermissionDto> list(UUID projectId) {
        access.require(projectId, ProjectRole.VIEWER);
        return dtos(permissions.findByProjectIdOrderByCreatedAtAsc(projectId));
    }

    @Transactional
    public PermissionDto grant(UUID projectId, UUID userId, ProjectRole role) {
        ProjectAccess pa = access.requireInteractive(projectId, ProjectRole.ADMIN);
        if (members.findByOrganizationIdAndUserId(pa.organizationId(), userId).isEmpty()) {
            throw ApiException.validation("userId", "must be a member of the project's organization");
        }
        ProjectPermission permission = permissions.findByProjectIdAndUserId(projectId, userId).orElse(null);
        ProjectRole previous = permission == null ? null : permission.getRole();
        if (permission == null) {
            permission = new ProjectPermission(projectId, userId, role, pa.principal().userId());
        } else {
            permission.setRole(role);
            permission.setGrantedBy(pa.principal().userId());
        }
        permissions.saveAndFlush(permission);
        audit.record(AuditRecord.of("permission.grant").project(pa.organizationId(), projectId)
                .target("user", userId)
                .meta("role", role.name())
                .meta("previousRole", previous == null ? null : previous.name()));
        return dtos(List.of(permission)).get(0);
    }

    @Transactional
    public void revoke(UUID projectId, UUID userId) {
        ProjectAccess pa = access.requireInteractive(projectId, ProjectRole.ADMIN);
        ProjectPermission permission = permissions.findByProjectIdAndUserId(projectId, userId)
                .orElseThrow(() -> ApiException.notFound("Permission"));
        permissions.delete(permission);
        audit.record(AuditRecord.of("permission.revoke").project(pa.organizationId(), projectId)
                .target("user", userId)
                .meta("role", permission.getRole().name()));
    }

    private List<PermissionDto> dtos(List<ProjectPermission> list) {
        Map<UUID, User> byId = users.findAllById(list.stream().map(ProjectPermission::getUserId).toList()).stream()
                .collect(Collectors.toMap(User::getId, Function.identity()));
        Map<UUID, UserRef> grantors = userRefs.resolve(list.stream()
                .flatMap(p -> Stream.of(p.getGrantedBy())).toList());
        return list.stream().filter(p -> byId.containsKey(p.getUserId())).map(p -> {
            User u = byId.get(p.getUserId());
            return new PermissionDto(u.getId(), u.getEmail(), u.getDisplayName(), p.getRole(),
                    grantors.get(p.getGrantedBy()), p.getCreatedAt());
        }).toList();
    }
}
