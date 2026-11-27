package dev.mcpforge.resource;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

public interface ResourceRepository extends JpaRepository<Resource, UUID> {

    List<Resource> findByProjectIdOrderByPositionAscCreatedAtAsc(UUID projectId);

    Optional<Resource> findByIdAndProjectId(UUID id, UUID projectId);

    boolean existsByProjectIdAndName(UUID projectId, String name);

    boolean existsByProjectIdAndUri(UUID projectId, String uri);

    @Query("select coalesce(max(r.position), -1) from Resource r where r.projectId = :projectId")
    int maxPosition(UUID projectId);
}
