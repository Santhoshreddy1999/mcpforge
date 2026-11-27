package dev.mcpforge.deployment;

import com.fasterxml.jackson.databind.JsonNode;
import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;

public interface DeploymentRepository extends JpaRepository<Deployment, UUID> {

    String ROW = "select new dev.mcpforge.deployment.DeploymentRow(d.id, d.projectId, d.serverId, d.versionId, "
            + "d.target, d.environment, d.status, d.imageRef, d.endpointUrl, d.config, d.error, d.requestedBy, "
            + "d.startedAt, d.finishedAt, d.createdAt) from Deployment d ";

    Optional<Deployment> findByIdAndProjectId(UUID id, UUID projectId);

    @Query(ROW + "where d.projectId = :projectId order by d.createdAt desc")
    List<DeploymentRow> listRows(UUID projectId);

    @Query(ROW + "where d.id = :id and d.projectId = :projectId")
    Optional<DeploymentRow> findRow(UUID id, UUID projectId);

    @Query(value = ROW + "where d.projectId in :projectIds order by d.createdAt desc",
            countQuery = "select count(d) from Deployment d where d.projectId in :projectIds")
    Page<DeploymentRow> pageRows(Collection<UUID> projectIds, Pageable pageable);

    @Query(value = ROW + "where d.projectId in :projectIds and d.status = :status order by d.createdAt desc",
            countQuery = "select count(d) from Deployment d where d.projectId in :projectIds and d.status = :status")
    Page<DeploymentRow> pageRowsByStatus(Collection<UUID> projectIds, Deployment.Status status, Pageable pageable);

    @Query("select d.log from Deployment d where d.id = :id")
    Optional<String> findLog(UUID id);

    @Query("select d.artifactIndex from Deployment d where d.id = :id")
    Optional<JsonNode> findArtifactIndex(UUID id);

    @Query("select d.artifact from Deployment d where d.id = :id and d.projectId = :projectId")
    Optional<byte[]> findArtifact(UUID id, UUID projectId);

    @Query(ROW + "where d.target = 'docker' and d.serverId is not null and d.status in :statuses")
    List<DeploymentRow> findDockerRows(Collection<Deployment.Status> statuses);

    @Modifying(flushAutomatically = true)
    @Query("update Deployment d set d.status = dev.mcpforge.deployment.Deployment.Status.SUPERSEDED, "
            + "d.finishedAt = coalesce(d.finishedAt, :now) "
            + "where d.projectId = :projectId and d.target = :target and d.environment = :environment "
            + "and d.id <> :keepId and d.status in :statuses")
    int supersede(UUID projectId, String target, String environment, UUID keepId,
                  Collection<Deployment.Status> statuses, Instant now);

    long countByProjectIdInAndStatusIn(Collection<UUID> projectIds, Collection<Deployment.Status> statuses);

    @Modifying(flushAutomatically = true)
    @Query("delete from Deployment d where d.projectId = :projectId")
    int deleteByProjectId(UUID projectId);
}
