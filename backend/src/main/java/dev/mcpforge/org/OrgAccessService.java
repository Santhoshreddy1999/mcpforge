package dev.mcpforge.org;

import dev.mcpforge.common.errors.ApiException;
import dev.mcpforge.common.security.AuthPrincipal;
import dev.mcpforge.common.security.CurrentPrincipal;
import java.util.UUID;
import org.springframework.stereotype.Service;

/** Organization-level checks for interactive users; non-members get 404, weaker roles 403. */
@Service
public class OrgAccessService {

    private final OrganizationMemberRepository members;

    public OrgAccessService(OrganizationMemberRepository members) {
        this.members = members;
    }

    public OrgRole requireMember(UUID organizationId) {
        AuthPrincipal principal = CurrentPrincipal.requireUser();
        return members.findByOrganizationIdAndUserId(organizationId, principal.userId())
                .map(OrganizationMember::getRole)
                .orElseThrow(() -> ApiException.notFound("Organization"));
    }

    public OrgRole requireRole(UUID organizationId, OrgRole required) {
        OrgRole role = requireMember(organizationId);
        if (!role.atLeast(required)) {
            throw ApiException.forbidden("Organization role " + required + " is required (you have " + role + ")");
        }
        return role;
    }
}
