package dev.mcpforge.ai;

import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;

public interface AiGenerationRepository extends JpaRepository<AiGeneration, UUID>,
        JpaSpecificationExecutor<AiGeneration> {
}
