package dev.mcpforge.prompt;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

public interface PromptRepository extends JpaRepository<Prompt, UUID> {

    List<Prompt> findByProjectIdOrderByPositionAscCreatedAtAsc(UUID projectId);

    Optional<Prompt> findByIdAndProjectId(UUID id, UUID projectId);

    boolean existsByProjectIdAndName(UUID projectId, String name);

    @Query("select coalesce(max(p.position), -1) from Prompt p where p.projectId = :projectId")
    int maxPosition(UUID projectId);
}
