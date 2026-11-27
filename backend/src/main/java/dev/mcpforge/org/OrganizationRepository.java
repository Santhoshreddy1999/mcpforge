package dev.mcpforge.org;

import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

public interface OrganizationRepository extends JpaRepository<Organization, UUID> {

    boolean existsBySlug(String slug);

    @Query("select o from Organization o, OrganizationMember m where m.organizationId = o.id and m.userId = :userId "
            + "order by m.createdAt asc, o.name asc")
    List<Organization> findAllForUser(UUID userId);
}
