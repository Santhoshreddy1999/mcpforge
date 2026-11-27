package dev.mcpforge.integration;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

public interface IntegrationRepository extends JpaRepository<Integration, UUID> {

    List<Integration> findByProjectIdOrderByPositionAscCreatedAtAsc(UUID projectId);

    Optional<Integration> findByIdAndProjectId(UUID id, UUID projectId);

    Optional<Integration> findByProjectIdAndKey(UUID projectId, String key);

    boolean existsByProjectIdAndKey(UUID projectId, String key);

    @Query("select coalesce(max(i.position), -1) from Integration i where i.projectId = :projectId")
    int maxPosition(UUID projectId);
}
