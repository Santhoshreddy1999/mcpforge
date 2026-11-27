package dev.mcpforge.org;

import dev.mcpforge.audit.AuditRecord;
import dev.mcpforge.audit.AuditService;
import dev.mcpforge.common.errors.ApiException;
import dev.mcpforge.common.security.CurrentPrincipal;
import dev.mcpforge.common.validation.Slugs;
import dev.mcpforge.org.OrgDtos.AddMemberRequest;
import dev.mcpforge.org.OrgDtos.MemberDto;
import dev.mcpforge.org.OrgDtos.OrganizationDto;
import dev.mcpforge.project.ProjectPermissionRepository;
import dev.mcpforge.user.User;
import dev.mcpforge.user.UserRepository;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class OrganizationService {

    private final OrganizationRepository organizations;
    private final OrganizationMemberRepository members;
    private final ProjectPermissionRepository permissions;
    private final UserRepository users;
    private final OrgAccessService access;
    private final AuditService audit;

    public OrganizationService(OrganizationRepository organizations, OrganizationMemberRepository members,
                               ProjectPermissionRepository permissions, UserRepository users,
                               OrgAccessService access, AuditService audit) {
        this.organizations = organizations;
        this.members = members;
        this.permissions = permissions;
        this.users = users;
        this.access = access;
        this.audit = audit;
    }

    /** Creates an organization with a unique slug and makes {@code ownerId} its OWNER. */
    @Transactional
    public Organization createOwned(String name, UUID ownerId) {
        String slug = Slugs.unique(Slugs.slugify(name, "workspace"), organizations::existsBySlug);
        Organization org = organizations.save(new Organization(name, slug));
        members.save(new OrganizationMember(org.getId(), ownerId, OrgRole.OWNER));
        return org;
    }

    @Transactional(readOnly = true)
    public List<OrganizationDto> listMine() {
        UUID userId = CurrentPrincipal.requireUser().userId();
        Map<UUID, OrgRole> roles = members.findByUserIdOrderByCreatedAtAsc(userId).stream()
                .collect(Collectors.toMap(OrganizationMember::getOrganizationId, OrganizationMember::getRole));
        List<Organization> orgs = organizations.findAllForUser(userId);
        Map<UUID, Long> counts = new HashMap<>();
        if (!orgs.isEmpty()) {
            members.countByOrganizationIds(orgs.stream().map(Organization::getId).toList())
                    .forEach(row -> counts.put((UUID) row[0], (Long) row[1]));
        }
        return orgs.stream().map(o -> toDto(o, counts.getOrDefault(o.getId(), 0L), roles.get(o.getId()))).toList();
    }

    @Transactional(readOnly = true)
    public OrganizationDto get(UUID orgId) {
        OrgRole role = access.requireMember(orgId);
        Organization org = organizations.findById(orgId).orElseThrow(() -> ApiException.notFound("Organization"));
        return toDto(org, members.countByOrganizationId(orgId), role);
    }

    @Transactional
    public OrganizationDto rename(UUID orgId, String name) {
        OrgRole role = access.requireRole(orgId, OrgRole.ADMIN);
        Organization org = organizations.findById(orgId).orElseThrow(() -> ApiException.notFound("Organization"));
        String previous = org.getName();
        org.setName(name.trim());
        audit.record(AuditRecord.of("organization.update").organization(orgId).target("organization", orgId)
                .meta("previousName", previous).meta("name", org.getName()));
        return toDto(org, members.countByOrganizationId(orgId), role);
    }

    @Transactional(readOnly = true)
    public List<MemberDto> members(UUID orgId) {
        access.requireMember(orgId);
        List<OrganizationMember> list = members.findByOrganizationIdOrderByCreatedAtAsc(orgId);
        Map<UUID, User> byId = users.findAllById(list.stream().map(OrganizationMember::getUserId).toList()).stream()
                .collect(Collectors.toMap(User::getId, Function.identity()));
        return list.stream().filter(m -> byId.containsKey(m.getUserId()))
                .map(m -> toDto(m, byId.get(m.getUserId()))).toList();
    }

    @Transactional
    public MemberDto addMember(UUID orgId, AddMemberRequest request) {
        OrgRole myRole = access.requireRole(orgId, OrgRole.ADMIN);
        if (request.role() == OrgRole.OWNER && myRole != OrgRole.OWNER) {
            throw ApiException.forbidden("Only owners can grant the OWNER role");
        }
        User user = users.findByEmailIgnoreCase(request.email().trim())
                .orElseThrow(() -> ApiException.notFound("User with this e-mail address"));
        if (members.findByOrganizationIdAndUserId(orgId, user.getId()).isPresent()) {
            throw ApiException.conflict("User is already a member of this organization");
        }
        OrganizationMember member = members.save(new OrganizationMember(orgId, user.getId(), request.role()));
        audit.record(AuditRecord.of("member.add").organization(orgId).target("user", user.getId())
                .meta("email", user.getEmail()).meta("role", request.role().name()));
        return toDto(member, user);
    }

    @Transactional
    public MemberDto updateMember(UUID orgId, UUID userId, OrgRole role) {
        OrgRole myRole = access.requireRole(orgId, OrgRole.ADMIN);
        OrganizationMember member = members.findByOrganizationIdAndUserId(orgId, userId)
                .orElseThrow(() -> ApiException.notFound("Member"));
        if ((role == OrgRole.OWNER || member.getRole() == OrgRole.OWNER) && myRole != OrgRole.OWNER) {
            throw ApiException.forbidden("Only owners can grant or change the OWNER role");
        }
        if (member.getRole() == OrgRole.OWNER && role != OrgRole.OWNER
                && members.countByOrganizationIdAndRole(orgId, OrgRole.OWNER) <= 1) {
            throw ApiException.conflict("The last owner of an organization cannot be demoted");
        }
        OrgRole previous = member.getRole();
        member.setRole(role);
        User user = users.findById(userId).orElseThrow(() -> ApiException.notFound("User"));
        audit.record(AuditRecord.of("member.update").organization(orgId).target("user", userId)
                .meta("email", user.getEmail()).meta("previousRole", previous.name()).meta("role", role.name()));
        return toDto(member, user);
    }

    @Transactional
    public void removeMember(UUID orgId, UUID userId) {
        OrgRole myRole = access.requireRole(orgId, OrgRole.ADMIN);
        OrganizationMember member = members.findByOrganizationIdAndUserId(orgId, userId)
                .orElseThrow(() -> ApiException.notFound("Member"));
        if (member.getRole() == OrgRole.OWNER) {
            if (myRole != OrgRole.OWNER) {
                throw ApiException.forbidden("Only owners can remove an owner");
            }
            if (members.countByOrganizationIdAndRole(orgId, OrgRole.OWNER) <= 1) {
                throw ApiException.conflict("The last owner of an organization cannot be removed");
            }
        }
        permissions.deleteByUserInOrganization(userId, orgId);
        members.delete(member);
        String email = users.findById(userId).map(User::getEmail).orElse(null);
        audit.record(AuditRecord.of("member.remove").organization(orgId).target("user", userId)
                .meta("email", email).meta("role", member.getRole().name()));
    }

    private static OrganizationDto toDto(Organization o, long memberCount, OrgRole myRole) {
        return new OrganizationDto(o.getId(), o.getName(), o.getSlug(), o.getPlan(), memberCount, myRole,
                o.getCreatedAt());
    }

    private static MemberDto toDto(OrganizationMember m, User u) {
        return new MemberDto(u.getId(), u.getEmail(), u.getDisplayName(), m.getRole(), m.getCreatedAt());
    }
}
