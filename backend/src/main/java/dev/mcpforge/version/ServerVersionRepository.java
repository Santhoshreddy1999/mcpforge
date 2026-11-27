package dev.mcpforge.version;

import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;

public interface ServerVersionRepository extends JpaRepository<ServerVersion, UUID> {

    String ROW = "select new dev.mcpforge.version.VersionRow(v.id, v.projectId, v.versionNumber, v.semver, "
            + "v.language, v.manifestHash, v.status, v.toolCount, v.fileIndex, v.artifactSize, v.summary, "
            + "v.lintReport, v.changelog, v.createdBy, v.createdAt, v.approvedBy, v.approvedAt, v.approvalNote) "
            + "from ServerVersion v ";
    String REF = "select new dev.mcpforge.version.VersionRef(v.id, v.projectId, v.versionNumber, v.semver, "
            + "v.status, v.createdAt) from ServerVersion v ";

    Optional<ServerVersion> findByIdAndProjectId(UUID id, UUID projectId);

    @Query("select v.manifest from ServerVersion v where v.id = :id")
    Optional<ObjectNode> findManifest(UUID id);

    @Query("select v.artifact from ServerVersion v where v.id = :id and v.projectId = :projectId")
    Optional<byte[]> findArtifact(UUID id, UUID projectId);

    @Query("select v.versionNumber from ServerVersion v where v.projectId = :projectId "
            + "and v.status = dev.mcpforge.version.ServerVersion.Status.APPROVED")
    List<Integer> approvedVersionNumbers(UUID projectId);

    @Query(ROW + "where v.projectId = :projectId order by v.versionNumber desc")
    List<VersionRow> listRows(UUID projectId);

    @Query(ROW + "where v.id = :id")
    Optional<VersionRow> findRow(UUID id);

    @Query(REF + "where v.id in :ids")
    List<VersionRef> findRefs(Collection<UUID> ids);

    @Query(REF + "where v.projectId in :projectIds and v.versionNumber = "
            + "(select max(v2.versionNumber) from ServerVersion v2 where v2.projectId = v.projectId)")
    List<VersionRef> findLatestRefs(Collection<UUID> projectIds);

    @Query("select v.id from ServerVersion v where v.projectId = :projectId order by v.versionNumber desc limit 1")
    Optional<UUID> findLatestId(UUID projectId);

    @Query("select coalesce(max(v.versionNumber), 0) from ServerVersion v where v.projectId = :projectId")
    int maxVersionNumber(UUID projectId);

    @Query("select v.semver from ServerVersion v where v.projectId = :projectId order by v.versionNumber desc limit 1")
    Optional<String> findLatestSemver(UUID projectId);

    @Query("select count(v) > 0 from ServerVersion v where v.projectId = :projectId and v.semver = :semver")
    boolean existsSemver(UUID projectId, String semver);

    @Modifying(flushAutomatically = true)
    @Query("update ServerVersion v set v.status = dev.mcpforge.version.ServerVersion.Status.SUPERSEDED "
            + "where v.projectId = :projectId and v.status = dev.mcpforge.version.ServerVersion.Status.APPROVED "
            + "and v.versionNumber < :versionNumber")
    int supersedeOlderApproved(UUID projectId, int versionNumber);
}
