package dev.mcpforge.credential;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface CredentialRepository extends JpaRepository<Credential, UUID> {

    List<Credential> findByProjectIdOrderByEnvVarAscEnvironmentAsc(UUID projectId);

    List<Credential> findByOrganizationIdAndProjectIdIsNull(UUID organizationId);

    Optional<Credential> findByIdAndProjectId(UUID id, UUID projectId);

    Optional<Credential> findByProjectIdAndEnvVarAndEnvironmentIsNull(UUID projectId, String envVar);

    Optional<Credential> findByProjectIdAndEnvVarAndEnvironment(UUID projectId, String envVar, String environment);

    default Optional<Credential> findScoped(UUID projectId, String envVar, String environment) {
        return environment == null ? findByProjectIdAndEnvVarAndEnvironmentIsNull(projectId, envVar)
                : findByProjectIdAndEnvVarAndEnvironment(projectId, envVar, environment);
    }
}
