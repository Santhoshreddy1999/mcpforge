package dev.mcpforge.project;

import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;

public interface ProjectPermissionRepository extends JpaRepository<ProjectPermission, ProjectPermission.Key> {

    Optional<ProjectPermission> findByProjectIdAndUserId(UUID projectId, UUID userId);

    List<ProjectPermission> findByProjectIdOrderByCreatedAtAsc(UUID projectId);

    List<ProjectPermission> findByUserIdAndProjectIdIn(UUID userId, Collection<UUID> projectIds);

    @Modifying
    @Query("delete from ProjectPermission pp where pp.userId = :userId and pp.projectId in "
            + "(select p.id from Project p where p.organizationId = :organizationId)")
    int deleteByUserInOrganization(UUID userId, UUID organizationId);

    @Query("select pp from ProjectPermission pp where pp.userId = :userId and pp.projectId in "
            + "(select p.id from Project p where p.organizationId = :organizationId) and pp.role in :roles")
    List<ProjectPermission> findByUserInOrganizationWithRoles(UUID userId, UUID organizationId,
                                                              Collection<ProjectRole> roles);
}
