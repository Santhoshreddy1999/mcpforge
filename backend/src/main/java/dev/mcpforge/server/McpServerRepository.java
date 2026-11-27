package dev.mcpforge.server;

import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

public interface McpServerRepository extends JpaRepository<McpServer, UUID> {

    List<McpServer> findByProjectIdOrderByEnvironmentAsc(UUID projectId);

    Optional<McpServer> findByIdAndProjectId(UUID id, UUID projectId);

    Optional<McpServer> findByProjectIdAndEnvironment(UUID projectId, String environment);

    List<McpServer> findByProjectIdIn(Collection<UUID> projectIds);

    List<McpServer> findByStatusIn(Collection<McpServer.Status> statuses);

    @Query("select s.status, count(s) from McpServer s group by s.status")
    List<Object[]> countByStatus();
}
