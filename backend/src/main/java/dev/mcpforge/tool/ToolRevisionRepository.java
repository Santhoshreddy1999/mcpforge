package dev.mcpforge.tool;

import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ToolRevisionRepository extends JpaRepository<ToolRevision, UUID> {

    List<ToolRevision> findByToolIdOrderByRevisionDesc(UUID toolId);
}
