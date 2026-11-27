package dev.mcpforge.environment;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ProjectEnvironmentRepository extends JpaRepository<ProjectEnvironment, UUID> {

    List<ProjectEnvironment> findByProjectIdOrderByNameAsc(UUID projectId);

    Optional<ProjectEnvironment> findByProjectIdAndName(UUID projectId, String name);
}
