package dev.mcpforge.deployment;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.mcpforge.audit.AuditRecord;
import dev.mcpforge.audit.AuditService;
import dev.mcpforge.client.GeneratorClient;
import dev.mcpforge.client.ServiceErrorException;
import dev.mcpforge.client.ServiceUnavailableException;
import dev.mcpforge.common.errors.ApiException;
import dev.mcpforge.common.errors.ErrorCodes;
import dev.mcpforge.common.json.Json;
import dev.mcpforge.common.pagination.PageQuery;
import dev.mcpforge.common.pagination.PageResponse;
import dev.mcpforge.common.security.CurrentPrincipal;
import dev.mcpforge.deployment.DeploymentDtos.Artifact;
import dev.mcpforge.deployment.DeploymentDtos.CreateDeploymentRequest;
import dev.mcpforge.deployment.DeploymentDtos.DeploymentDetail;
import dev.mcpforge.deployment.DeploymentDtos.DeploymentDto;
import dev.mcpforge.deployment.DeploymentDtos.VersionSummary;
import dev.mcpforge.project.Project;
import dev.mcpforge.project.ProjectAccess;
import dev.mcpforge.project.ProjectAccessService;
import dev.mcpforge.project.ProjectRepository;
import dev.mcpforge.project.ProjectRole;
import dev.mcpforge.server.McpServer;
import dev.mcpforge.server.McpServerRepository;
import dev.mcpforge.server.ServerDtos.ServerDto;
import dev.mcpforge.server.ServerService;
import dev.mcpforge.user.UserRef;
import dev.mcpforge.user.UserRefResolver;
import dev.mcpforge.version.ArtifactZip;
import dev.mcpforge.version.ServerVersion;
import dev.mcpforge.version.ServerVersionRepository;
import dev.mcpforge.version.VersionRef;
import dev.mcpforge.version.VersionRow;
import dev.mcpforge.version.VersionService;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.data.domain.Page;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Deployments of approved versions. {@code docker} runs as a managed container through the
 * runtime; {@code local}, {@code docker-compose} and {@code kubernetes} produce an artifact bundle
 * (generated project plus the generator's deployment files) and end in {@code ARTIFACTS_READY}.
 */
@Service
public class DeploymentService {

    public static final String DEFAULT_ENVIRONMENT = "production";
    static final Set<String> TARGETS = Set.of("local", "docker", "docker-compose", "kubernetes");
    public static final List<Deployment.Status> ACTIVE = List.of(Deployment.Status.PENDING,
            Deployment.Status.BUILDING, Deployment.Status.DEPLOYING, Deployment.Status.RUNNING,
            Deployment.Status.ARTIFACTS_READY);
    static final List<Deployment.Status> DOCKER_TRACKED = List.of(Deployment.Status.BUILDING,
            Deployment.Status.DEPLOYING, Deployment.Status.RUNNING);

    private final DeploymentRepository deployments;
    private final ServerVersionRepository versions;
    private final VersionService versionService;
    private final ServerService serverService;
    private final McpServerRepository servers;
    private final ProjectRepository projects;
    private final ProjectAccessService access;
    private final GeneratorClient generator;
    private final UserRefResolver userRefs;
    private final AuditService audit;
    private final Clock clock;
    private final TransactionTemplate tx;

    public DeploymentService(DeploymentRepository deployments, ServerVersionRepository versions,
                             VersionService versionService, ServerService serverService,
                             McpServerRepository servers, ProjectRepository projects, ProjectAccessService access,
                             GeneratorClient generator, UserRefResolver userRefs, AuditService audit, Clock clock,
                             PlatformTransactionManager transactionManager) {
        this.deployments = deployments;
        this.versions = versions;
        this.versionService = versionService;
        this.serverService = serverService;
        this.servers = servers;
        this.projects = projects;
        this.access = access;
        this.generator = generator;
        this.userRefs = userRefs;
        this.audit = audit;
        this.clock = clock;
        this.tx = new TransactionTemplate(transactionManager);
    }

    public DeploymentDto create(UUID projectId, CreateDeploymentRequest request) {
        ProjectAccess pa = access.require(projectId, ProjectRole.OPERATOR);
        String target = request.target().toLowerCase(Locale.ROOT);
        if (!TARGETS.contains(target)) {
            throw ApiException.validation("target", "must be one of local, docker, docker-compose, kubernetes");
        }
        String environment = request.environment() == null || request.environment().isBlank()
                ? DEFAULT_ENVIRONMENT : request.environment();
        VersionRow version = versionService.requireRow(projectId, request.versionId());
        if (version.status() != ServerVersion.Status.APPROVED) {
            throw ApiException.approvalRequired("Only APPROVED versions can be deployed; version "
                    + version.semver() + " is " + version.status());
        }
        ObjectNode config = Json.object();
        if (request.replicas() != null) {
            config.put("replicas", request.replicas());
        }
        if (request.namespace() != null && !request.namespace().isBlank()) {
            config.put("namespace", request.namespace());
        }
        if (request.imageRepository() != null && !request.imageRepository().isBlank()) {
            config.put("imageRepository", request.imageRepository());
        }
        UUID actor = CurrentPrincipal.userIdOrNull();
        UUID deploymentId = tx.execute(s -> {
            Deployment d = new Deployment(projectId, version.id(), target, environment, config, Json.array(), actor);
            d.setStartedAt(clock.instant());
            d.appendLog(line("Deployment of version " + version.semver() + " (#" + version.versionNumber() + ") to "
                    + target + "/" + environment + " requested"));
            deployments.saveAndFlush(d);
            audit.record(AuditRecord.of("deployment.create").project(pa.organizationId(), projectId)
                    .target("deployment", d.getId())
                    .meta("target", target)
                    .meta("environment", environment)
                    .meta("versionId", version.id())
                    .meta("semver", version.semver()));
            return d.getId();
        });
        Objects.requireNonNull(deploymentId);
        try {
            if (target.equals("docker")) {
                deployDocker(pa, deploymentId, version, environment);
            } else {
                buildBundle(pa.project(), deploymentId, version, target, environment, config);
            }
        } catch (ApiException | ServiceUnavailableException | ServiceErrorException e) {
            fail(pa, deploymentId, e.getMessage());
            throw e;
        }
        return tx.execute(s -> dto(deployments.findRow(deploymentId, projectId).orElseThrow()));
    }

    private void deployDocker(ProjectAccess pa, UUID deploymentId, VersionRow version, String environment) {
        ServerDto server = serverService.start(pa.projectId(), environment, version.id());
        tx.executeWithoutResult(s -> {
            Deployment d = deployments.findById(deploymentId).orElseThrow();
            d.setServerId(server.id());
            d.setStatus(fromServer(server.status(), d.getStatus()));
            d.setEndpointUrl(server.endpointUrl());
            d.appendLog(line("Runtime accepted server " + server.id() + " (status " + server.status() + ")"));
            deployments.flush();
            deployments.supersede(pa.projectId(), "docker", environment, deploymentId, ACTIVE, clock.instant());
        });
    }

    private void buildBundle(Project project, UUID deploymentId, VersionRow version, String target,
                             String environment, ObjectNode config) {
        ObjectNode manifest = versions.findManifest(version.id()).orElseThrow(() -> ApiException.notFound("Version"));
        String imageRef = Json.text(config, "imageRepository", project.getSlug()) + ":" + version.semver();
        ObjectNode request = Json.object();
        request.set("manifest", manifest);
        request.put("target", target);
        request.put("imageRef", imageRef);
        if (config.has("replicas")) {
            request.put("replicas", config.get("replicas").asInt());
        }
        if (config.has("namespace")) {
            request.put("namespace", config.get("namespace").asText());
        }
        request.put("environment", environment);
        JsonNode bundle = generator.deploymentBundle(request);

        Map<String, String> languages = new HashMap<>();
        for (JsonNode entry : version.fileIndex()) {
            languages.put(entry.path("path").asText(), Json.text(entry, "language"));
        }
        List<ArtifactZip.Entry> extra = new ArrayList<>();
        for (JsonNode file : bundle.path("files")) {
            String path = file.path("path").asText();
            extra.add(new ArtifactZip.Entry(path, file.path("content").asText("")));
            languages.put(path, Json.text(file, "language"));
        }
        List<String> instructions = Json.strings(bundle, "instructions");
        byte[] zip;
        try {
            zip = ArtifactZip.overlay(versionService.artifact(project.getId(), version.id()), extra, "");
        } catch (IllegalArgumentException e) {
            throw ApiException.unprocessable(ErrorCodes.UPSTREAM_ERROR, "Generator returned an invalid deployment "
                    + "bundle: " + e.getMessage());
        }
        ArrayNode index = Json.array();
        ArtifactZip.read(zip).forEach((path, content) -> {
            ObjectNode entry = index.addObject();
            entry.put("path", path);
            entry.put("size", content.getBytes(StandardCharsets.UTF_8).length);
            if (languages.get(path) != null) {
                entry.put("language", languages.get(path));
            }
        });
        tx.executeWithoutResult(s -> {
            Deployment d = deployments.findById(deploymentId).orElseThrow();
            d.storeArtifact(zip, index);
            d.setImageRef(imageRef);
            d.setStatus(Deployment.Status.ARTIFACTS_READY);
            d.setFinishedAt(clock.instant());
            d.appendLog(line("Artifact bundle ready (" + extra.size() + " deployment files, " + index.size()
                    + " files total)"));
            instructions.forEach(i -> d.appendLog(line("Next step: " + i)));
            deployments.flush();
            deployments.supersede(project.getId(), target, environment, deploymentId,
                    List.of(Deployment.Status.ARTIFACTS_READY), clock.instant());
        });
    }

    private void fail(ProjectAccess pa, UUID deploymentId, String message) {
        String error = message == null || message.isBlank() ? "Deployment failed" : message;
        tx.executeWithoutResult(s -> deployments.findById(deploymentId).ifPresent(d -> {
            d.setStatus(Deployment.Status.FAILED);
            d.setError(error);
            d.setFinishedAt(clock.instant());
            d.appendLog(line("Failed: " + error));
            audit.record(AuditRecord.of("deployment.fail").project(pa.organizationId(), pa.projectId())
                    .target("deployment", deploymentId)
                    .outcome(AuditRecord.Outcome.FAILURE)
                    .meta("error", error));
        }));
    }

    public DeploymentDto stop(UUID projectId, UUID deploymentId) {
        ProjectAccess pa = access.require(projectId, ProjectRole.OPERATOR);
        Deployment deployment = deployments.findByIdAndProjectId(deploymentId, projectId)
                .orElseThrow(() -> ApiException.notFound("Deployment"));
        if (!ACTIVE.contains(deployment.getStatus())) {
            throw ApiException.conflict(ErrorCodes.INVALID_STATE, "Deployment is " + deployment.getStatus());
        }
        if (deployment.getTarget().equals("docker") && deployment.getServerId() != null
                && servers.findByIdAndProjectId(deployment.getServerId(), projectId).isPresent()) {
            serverService.stop(projectId, deployment.getServerId());
        }
        return tx.execute(s -> {
            Deployment d = deployments.findByIdAndProjectId(deploymentId, projectId).orElseThrow();
            d.setStatus(Deployment.Status.STOPPED);
            d.setFinishedAt(clock.instant());
            d.appendLog(line("Stopped"));
            deployments.flush();
            audit.record(AuditRecord.of("deployment.stop").project(pa.organizationId(), projectId)
                    .target("deployment", deploymentId)
                    .meta("target", d.getTarget())
                    .meta("environment", d.getEnvironment()));
            return dto(DeploymentRow.of(d));
        });
    }

    @Transactional(readOnly = true)
    public List<DeploymentDto> list(UUID projectId) {
        access.require(projectId, ProjectRole.VIEWER);
        return dtos(deployments.listRows(projectId));
    }

    @Transactional(readOnly = true)
    public PageResponse<DeploymentDto> page(UUID organizationId, String status, Integer page, Integer size) {
        PageQuery query = PageQuery.of(page, size);
        Deployment.Status filter = null;
        if (status != null && !status.isBlank()) {
            try {
                filter = Deployment.Status.valueOf(status.toUpperCase(Locale.ROOT));
            } catch (IllegalArgumentException e) {
                throw ApiException.validation("status", "unknown deployment status");
            }
        }
        List<UUID> ids = access.visibleProjects(CurrentPrincipal.require(), organizationId).stream()
                .map(Project::getId).toList();
        if (ids.isEmpty()) {
            return PageResponse.of(List.of(), query, 0);
        }
        Page<DeploymentRow> rows = filter == null ? deployments.pageRows(ids, query.pageable())
                : deployments.pageRowsByStatus(ids, filter, query.pageable());
        List<DeploymentDto> items = dtos(rows.getContent());
        return PageResponse.of(items, query, rows.getTotalElements());
    }

    /** Most recent deployments of the given projects (dashboard). */
    @Transactional(readOnly = true)
    public List<DeploymentDto> recent(Collection<UUID> projectIds, int limit) {
        if (projectIds.isEmpty()) {
            return List.of();
        }
        return dtos(deployments.pageRows(projectIds, PageQuery.of(0, limit).pageable()).getContent());
    }

    @Transactional(readOnly = true)
    public DeploymentDetail detail(UUID projectId, UUID deploymentId) {
        access.require(projectId, ProjectRole.VIEWER);
        DeploymentRow row = deployments.findRow(deploymentId, projectId)
                .orElseThrow(() -> ApiException.notFound("Deployment"));
        return DeploymentDetail.of(dto(row), deployments.findLog(deploymentId).orElse(""),
                deployments.findArtifactIndex(deploymentId).orElse(Json.array()));
    }

    @Transactional(readOnly = true)
    public Artifact artifact(UUID projectId, UUID deploymentId) {
        ProjectAccess pa = access.require(projectId, ProjectRole.VIEWER);
        DeploymentRow row = deployments.findRow(deploymentId, projectId)
                .orElseThrow(() -> ApiException.notFound("Deployment"));
        byte[] zip = deployments.findArtifact(deploymentId, projectId).orElse(null);
        if (zip == null) {
            throw ApiException.notFound("Deployment artifact");
        }
        VersionRef version = versions.findRefs(List.of(row.versionId())).stream().findFirst().orElse(null);
        String suffix = version == null ? row.id().toString().substring(0, 8) : version.semver();
        return new Artifact(pa.project().getSlug() + "-" + row.target() + "-" + suffix + ".zip", zip);
    }

    /** Mirrors managed-container state onto docker deployments (scheduled after the server refresh). */
    public void syncDocker() {
        List<DeploymentRow> rows = deployments.findDockerRows(DOCKER_TRACKED);
        if (rows.isEmpty()) {
            return;
        }
        tx.executeWithoutResult(s -> {
            for (DeploymentRow row : rows) {
                McpServer server = servers.findById(row.serverId()).orElse(null);
                Deployment d = deployments.findById(row.id()).orElse(null);
                if (d == null) {
                    continue;
                }
                Deployment.Status next;
                if (server == null) {
                    next = Deployment.Status.STOPPED;
                } else if (!row.versionId().equals(server.getCurrentVersionId())) {
                    next = Deployment.Status.SUPERSEDED;
                } else {
                    next = fromServer(server.getStatus(), d.getStatus());
                    d.setEndpointUrl(server.getEndpointUrl());
                }
                if (next != d.getStatus()) {
                    d.setStatus(next);
                    d.appendLog(line("Status changed to " + next));
                    if (next == Deployment.Status.FAILED && server != null) {
                        d.setError(server.getLastError());
                    }
                    if (!ACTIVE.contains(next)) {
                        d.setFinishedAt(clock.instant());
                    }
                }
            }
        });
    }

    static Deployment.Status fromServer(McpServer.Status status, Deployment.Status current) {
        return switch (status) {
            case BUILDING -> Deployment.Status.BUILDING;
            case STARTING -> Deployment.Status.DEPLOYING;
            case RUNNING, UNHEALTHY -> Deployment.Status.RUNNING;
            case FAILED -> Deployment.Status.FAILED;
            case STOPPED, STOPPING -> current == Deployment.Status.PENDING ? current : Deployment.Status.STOPPED;
        };
    }

    private DeploymentDto dto(DeploymentRow row) {
        return dtos(List.of(row)).get(0);
    }

    private List<DeploymentDto> dtos(List<DeploymentRow> rows) {
        if (rows.isEmpty()) {
            return List.of();
        }
        Map<UUID, VersionRef> refs = versions.findRefs(rows.stream().map(DeploymentRow::versionId).distinct()
                .toList()).stream().collect(Collectors.toMap(VersionRef::id, Function.identity()));
        Map<UUID, String> names = projects.findAllById(rows.stream().map(DeploymentRow::projectId).distinct()
                .toList()).stream().collect(Collectors.toMap(Project::getId, Project::getName));
        Map<UUID, UserRef> users = userRefs.resolve(rows.stream().map(DeploymentRow::requestedBy).toList());
        return rows.stream().map(r -> {
            VersionRef v = refs.get(r.versionId());
            return new DeploymentDto(r.id(), r.projectId(), names.get(r.projectId()), r.serverId(),
                    v == null ? null : new VersionSummary(v.id(), v.versionNumber(), v.semver()), r.target(),
                    r.environment(), r.status(), r.imageRef(), r.endpointUrl(),
                    r.config() == null ? Json.object() : r.config(), r.error(), users.get(r.requestedBy()),
                    r.startedAt(), r.finishedAt(), r.createdAt());
        }).toList();
    }

    private String line(String message) {
        return "[" + clock.instant() + "] " + message;
    }
}
