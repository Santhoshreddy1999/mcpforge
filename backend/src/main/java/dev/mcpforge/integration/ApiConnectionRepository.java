package dev.mcpforge.integration;

import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ApiConnectionRepository extends JpaRepository<ApiConnection, UUID> {
}
