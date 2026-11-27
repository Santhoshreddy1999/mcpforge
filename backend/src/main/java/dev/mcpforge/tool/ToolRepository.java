package dev.mcpforge.tool;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

public interface ToolRepository extends JpaRepository<Tool, UUID> {

    List<Tool> findByProjectIdOrderByPositionAscCreatedAtAsc(UUID projectId);

    Optional<Tool> findByIdAndProjectId(UUID id, UUID projectId);

    Optional<Tool> findByProjectIdAndName(UUID projectId, String name);

    boolean existsByProjectIdAndName(UUID projectId, String name);

    @Query("select coalesce(max(t.position), -1) from Tool t where t.projectId = :projectId")
    int maxPosition(UUID projectId);

    long countByProjectId(UUID projectId);
}
