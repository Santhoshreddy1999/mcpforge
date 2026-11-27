package dev.mcpforge.apikey;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.transaction.annotation.Transactional;

public interface ApiKeyRepository extends JpaRepository<ApiKey, UUID> {

    Optional<ApiKey> findByPrefix(String prefix);

    boolean existsByPrefix(String prefix);

    List<ApiKey> findByOrganizationIdAndSystemManagedFalseOrderByCreatedAtDesc(UUID organizationId);

    List<ApiKey> findByProjectIdOrderByCreatedAtDesc(UUID projectId);

    List<ApiKey> findByProjectIdAndSystemManagedTrueAndRevokedAtIsNull(UUID projectId);

    @Transactional
    @Modifying
    @Query("update ApiKey k set k.lastUsedAt = :now where k.id = :id")
    int touchLastUsed(UUID id, Instant now);
}
