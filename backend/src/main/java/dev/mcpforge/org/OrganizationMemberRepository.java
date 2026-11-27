package dev.mcpforge.org;

import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

public interface OrganizationMemberRepository extends JpaRepository<OrganizationMember, OrganizationMember.Key> {

    Optional<OrganizationMember> findByOrganizationIdAndUserId(UUID organizationId, UUID userId);

    List<OrganizationMember> findByUserIdOrderByCreatedAtAsc(UUID userId);

    List<OrganizationMember> findByOrganizationIdOrderByCreatedAtAsc(UUID organizationId);

    long countByOrganizationId(UUID organizationId);

    long countByOrganizationIdAndRole(UUID organizationId, OrgRole role);

    @Query("select m.organizationId, count(m) from OrganizationMember m where m.organizationId in :orgIds "
            + "group by m.organizationId")
    List<Object[]> countByOrganizationIds(Collection<UUID> orgIds);
}
