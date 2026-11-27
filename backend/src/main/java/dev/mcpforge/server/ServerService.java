package dev.mcpforge.server;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.mcpforge.apikey.ApiKeyService;
import dev.mcpforge.audit.AuditRecord;
import dev.mcpforge.audit.AuditService;
import dev.mcpforge.client.RuntimeClient;
import dev.mcpforge.client.ServiceErrorException;
import dev.mcpforge.client.ServiceUnavailableException;
import dev.mcpforge.common.crypto.EncryptedValue;
import dev.mcpforge.common.crypto.RandomTokens;
import dev.mcpforge.common.crypto.SecretCipher;
import dev.mcpforge.common.errors.ApiException;
import dev.mcpforge.common.errors.ErrorCodes;
import dev.mcpforge.common.json.Json;
import dev.mcpforge.common.redaction.Redactor;
import dev.mcpforge.config.McpforgeProperties;
import dev.mcpforge.manifest.EnvRequirementService;
import dev.mcpforge.project.Project;
import dev.mcpforge.project.ProjectAccess;
import dev.mcpforge.project.ProjectAccessService;
import dev.mcpforge.project.ProjectRole;
import dev.mcpforge.server.LaunchPlanner.LaunchPlan;
import dev.mcpforge.server.ServerDtos.CurrentVersion;
import dev.mcpforge.server.ServerDtos.ServerDto;
import dev.mcpforge.version.ServerVersionRepository;
import dev.mcpforge.version.VersionRef;
import dev.mcpforge.version.VersionRow;
import dev.mcpforge.version.VersionService;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Sandbox servers: one per project and environment, executed by the runtime service. Remote
 * calls happen outside database transactions; state changes are written afterwards.
 */
@Service
public class ServerService {

    private static final Logger log = LoggerFactory.getLogger(ServerService.class);

    public static final String SANDBOX_KEY_PREFIX = "mcpsbx_";
    static final int DEFAULT_LOG_TAIL = 200;
    static final int MAX_LOG_TAIL = 2000;

    private final McpServerRepository servers;
    private final ServerVersionRepository versions;
    private final VersionService versionService;
    private final ProjectAccessService access;
    private final LaunchPlanner planner;
    private final RuntimeClient runtime;
    private final ApiKeyService apiKeys;
    private final SecretCipher cipher;
    private final Redactor redactor;
    private final AuditService audit;
    private final McpforgeProperties properties;
    private final Clock clock;
    private final TransactionTemplate tx;

    public ServerService(McpServerRepository servers, ServerVersionRepository versions, VersionService versionService,
                         ProjectAccessService access, LaunchPlanner planner, RuntimeClient runtime,
                         ApiKeyService apiKeys, SecretCipher cipher, Redactor redactor, AuditService audit,
                         McpforgeProperties properties, Clock clock, PlatformTransactionManager transactionManager) {
        this.servers = servers;
        this.versions = versions;
        this.versionService = versionService;
        this.access = access;
        this.planner = planner;
        this.runtime = runtime;
        this.apiKeys = apiKeys;
        this.cipher = cipher;
        this.redactor = redactor;
        this.audit = audit;
        this.properties = properties;
        this.clock = clock;
        this.tx = new TransactionTemplate(transactionManager);
    }

    @Transactional(readOnly = true)
    public List<ServerDto> list(UUID projectId) {
        access.require(projectId, ProjectRole.VIEWER);
        return views(servers.findByProjectIdOrderByEnvironmentAsc(projectId));
    }

    /** The stored server, refreshed from the runtime when it is active (best effort). */
    public ServerDto get(UUID projectId, UUID serverId) {
        access.require(projectId, ProjectRole.VIEWER);
        McpServer server = require(projectId, serverId);
        if (server.isActive()) {
            refreshOne(serverId);
        }
        return tx.execute(s -> view(require(projectId, serverId)));
    }

    public ServerDto start(UUID projectId, String environment, UUID versionId) {
        ProjectAccess pa = access.require(projectId, ProjectRole.OPERATOR);
        Project project = pa.project();
        String env = environment == null || environment.isBlank()
                ? EnvRequirementService.DEFAULT_ENVIRONMENT : environment;
        VersionRow version = versionId != null ? versionService.requireRow(projectId, versionId)
                : versions.findLatestId(projectId).flatMap(versions::findRow)
                .orElseThrow(() -> ApiException.conflict(ErrorCodes.NO_VERSION,
                        "Generate a version before starting a server"));
        ObjectNode manifest = versions.findManifest(version.id()).orElseThrow(() -> ApiException.notFound("Version"));
        LaunchPlan plan = planner.plan(project, manifest, env);

        McpServer server = tx.execute(s -> servers.findByProjectIdAndEnvironment(projectId, env)
                .orElseGet(() -> servers.saveAndFlush(new McpServer(projectId, env,
                        truncate(project.getSlug() + "-" + env, 120)))));
        Objects.requireNonNull(server);
        String serverId = server.getId().toString();

        ObjectNode envNode = Json.object();
        plan.values().forEach(envNode::put);
        envNode.put("MCP_TRANSPORT", LaunchPlanner.SANDBOX_TRANSPORT);
        envNode.put("MCP_HOST", "0.0.0.0");
        envNode.put("MCP_PORT", Integer.toString(plan.port()));
        String accessKey = null;
        if (plan.authEnforced()) {
            accessKey = SANDBOX_KEY_PREFIX + RandomTokens.alphanumeric(40);
            String existing = plan.values().get("MCP_API_KEYS");
            envNode.put("MCP_API_KEYS", existing == null || existing.isBlank() ? accessKey
                    : existing.strip() + ";" + accessKey);
        }
        if (plan.telemetry()) {
            envNode.put("MCPFORGE_TELEMETRY_URL", properties.telemetryUrl());
            envNode.put("MCPFORGE_API_KEY", apiKeys.issueTelemetryKey(project.getOrganizationId(), projectId, env));
            envNode.put("MCPFORGE_SERVER_ID", serverId);
        }

        ObjectNode request = Json.object();
        request.put("projectId", projectId.toString());
        request.put("versionId", version.id().toString());
        request.put("artifact", Base64.getEncoder().encodeToString(versionService.artifact(projectId, version.id())));
        request.put("language", plan.language());
        request.set("env", envNode);
        request.put("port", plan.port());
        request.put("path", plan.path());
        ObjectNode labels = request.putObject("labels");
        labels.put("mcpforge.project", project.getSlug());
        labels.put("mcpforge.environment", env);
        labels.put("mcpforge.server", serverId);
        if (plan.devServices()) {
            request.put("devServices", true);
        }

        JsonNode state;
        try {
            state = runtime.start(serverId, request);
        } catch (RuntimeException e) {
            if (plan.telemetry()) {
                apiKeys.revokeTelemetryKey(projectId, env);
            }
            throw e;
        }
        String key = accessKey;
        return tx.execute(s -> {
            McpServer fresh = require(projectId, server.getId());
            Instant now = clock.instant();
            fresh.setCurrentVersionId(version.id());
            fresh.setStatus(McpServer.Status.BUILDING);
            fresh.setHealth(McpServer.Health.UNKNOWN);
            fresh.setLastError(null);
            fresh.setStartedAt(now);
            fresh.setStoppedAt(null);
            if (key != null) {
                EncryptedValue encrypted = cipher.encrypt(key);
                fresh.setAccessKey(encrypted.ciphertext(), encrypted.nonce(), encrypted.keyVersion());
            } else {
                fresh.setAccessKey(null, null, null);
            }
            if (state != null) {
                RuntimeState.apply(fresh, state, now);
            }
            fresh.touch();
            audit.record(AuditRecord.of("server.start").project(project.getOrganizationId(), projectId)
                    .target("server", fresh.getId())
                    .meta("environment", env)
                    .meta("versionId", version.id())
                    .meta("versionNumber", version.versionNumber())
                    .meta("versionStatus", version.status().name())
                    .meta("devServices", plan.devServices() ? true : null));
            return view(fresh);
        });
    }

    public ServerDto stop(UUID projectId, UUID serverId) {
        ProjectAccess pa = access.require(projectId, ProjectRole.OPERATOR);
        McpServer server = require(projectId, serverId);
        JsonNode state = null;
        try {
            state = runtime.stop(serverId.toString());
        } catch (ServiceErrorException e) {
            if (e.status() != 404) {
                throw e;
            }
        }
        apiKeys.revokeTelemetryKey(projectId, server.getEnvironment());
        JsonNode result = state;
        return tx.execute(s -> {
            McpServer fresh = require(projectId, serverId);
            Instant now = clock.instant();
            if (result != null) {
                RuntimeState.apply(fresh, result, now);
            }
            if (result == null || fresh.getStatus() != McpServer.Status.STOPPING) {
                fresh.setStatus(McpServer.Status.STOPPED);
                fresh.setHealth(McpServer.Health.UNKNOWN);
            }
            if (fresh.getStoppedAt() == null || fresh.getStatus() == McpServer.Status.STOPPED) {
                fresh.setStoppedAt(now);
            }
            fresh.setAccessKey(null, null, null);
            fresh.touch();
            audit.record(AuditRecord.of("server.stop").project(pa.organizationId(), projectId)
                    .target("server", serverId)
                    .meta("environment", fresh.getEnvironment()));
            return view(fresh);
        });
    }

    public ServerDto restart(UUID projectId, UUID serverId) {
        ProjectAccess pa = access.require(projectId, ProjectRole.OPERATOR);
        McpServer server = require(projectId, serverId);
        if (server.getCurrentVersionId() == null) {
            throw ApiException.conflict(ErrorCodes.NO_VERSION, "The server has never been started");
        }
        if (!server.isActive()) {
            // A stopped server's keys were revoked; a fresh start issues new ones.
            return start(projectId, server.getEnvironment(), server.getCurrentVersionId());
        }
        JsonNode state;
        try {
            state = runtime.restart(serverId.toString());
        } catch (ServiceErrorException e) {
            if (e.status() == 404) {
                return start(projectId, server.getEnvironment(), server.getCurrentVersionId());
            }
            throw e;
        }
        return tx.execute(s -> {
            McpServer fresh = require(projectId, serverId);
            if (state != null) {
                RuntimeState.apply(fresh, state, clock.instant());
            }
            fresh.touch();
            audit.record(AuditRecord.of("server.restart").project(pa.organizationId(), projectId)
                    .target("server", serverId)
                    .meta("environment", fresh.getEnvironment()));
            return view(fresh);
        });
    }

    public JsonNode logs(UUID projectId, UUID serverId, Integer tail) {
        access.require(projectId, ProjectRole.VIEWER);
        require(projectId, serverId);
        int lines = tail == null ? DEFAULT_LOG_TAIL : Math.max(1, Math.min(MAX_LOG_TAIL, tail));
        ObjectNode out = Json.object();
        ArrayNode array = out.putArray("lines");
        JsonNode response;
        try {
            response = runtime.logs(serverId.toString(), lines);
        } catch (ServiceErrorException e) {
            if (e.status() == 404) {
                return out;
            }
            throw e;
        }
        for (JsonNode line : response.path("lines")) {
            ObjectNode l = array.addObject();
            l.put("ts", line.path("ts").asText());
            l.put("stream", line.path("stream").asText("system"));
            l.put("message", redactor.redact(line.path("message").asText("")));
        }
        return out;
    }

    /** Removes the project's servers from the runtime; active servers must be removed successfully. */
    public void shutdownForDeletion(Project project) {
        for (McpServer server : servers.findByProjectIdOrderByEnvironmentAsc(project.getId())) {
            try {
                runtime.delete(server.getId().toString());
            } catch (ServiceErrorException e) {
                if (e.status() != 404 && server.isActive()) {
                    throw e;
                }
            } catch (ServiceUnavailableException e) {
                if (server.isActive()) {
                    throw e;
                }
                log.debug("Runtime unavailable while removing inactive server {}", server.getId());
            }
        }
    }

    /** Reconciles active servers with the runtime's view (scheduled). */
    public void refreshActive() {
        List<McpServer> active = servers.findByStatusIn(McpServer.Status.ACTIVE);
        if (active.isEmpty()) {
            return;
        }
        JsonNode list;
        try {
            list = runtime.listServers();
        } catch (ServiceUnavailableException | ServiceErrorException e) {
            log.debug("Skipping server refresh: {}", e.getMessage());
            return;
        }
        Map<String, JsonNode> known = new HashMap<>();
        for (JsonNode s : list) {
            known.put(s.path("serverId").asText(), s);
        }
        tx.executeWithoutResult(status -> {
            Instant now = clock.instant();
            for (McpServer stale : active) {
                servers.findById(stale.getId()).filter(McpServer::isActive).ifPresent(server -> {
                    JsonNode state = known.get(server.getId().toString());
                    if (state == null) {
                        markGone(server, now);
                    } else {
                        RuntimeState.apply(server, state, now);
                    }
                });
            }
        });
    }

    /** Decrypted sandbox access key of a server enforcing authentication, if any. */
    public Optional<String> accessKey(McpServer server) {
        if (server.getAccessKeyCiphertext() == null) {
            return Optional.empty();
        }
        return Optional.of(cipher.decrypt(server.getAccessKeyCiphertext(), server.getAccessKeyNonce()));
    }

    public McpServer require(UUID projectId, UUID serverId) {
        return servers.findByIdAndProjectId(serverId, projectId).orElseThrow(() -> ApiException.notFound("Server"));
    }

    private void refreshOne(UUID serverId) {
        JsonNode state;
        try {
            state = runtime.get(serverId.toString());
        } catch (ServiceUnavailableException e) {
            return;
        } catch (ServiceErrorException e) {
            if (e.status() != 404) {
                return;
            }
            state = null;
        }
        JsonNode result = state;
        tx.executeWithoutResult(s -> servers.findById(serverId).ifPresent(server -> {
            Instant now = clock.instant();
            if (result == null) {
                if (server.isActive()) {
                    markGone(server, now);
                }
            } else {
                RuntimeState.apply(server, result, now);
            }
        }));
    }

    private void markGone(McpServer server, Instant now) {
        boolean stopping = server.getStatus() == McpServer.Status.STOPPING;
        server.setStatus(stopping ? McpServer.Status.STOPPED : McpServer.Status.FAILED);
        server.setHealth(McpServer.Health.UNKNOWN);
        server.setStoppedAt(now);
        if (!stopping) {
            server.setLastError("The runtime no longer runs this server");
        }
    }

    public List<ServerDto> views(Collection<McpServer> list) {
        Map<UUID, VersionRef> refs = versions.findRefs(list.stream().map(McpServer::getCurrentVersionId)
                        .filter(Objects::nonNull).distinct().toList()).stream()
                .collect(Collectors.toMap(VersionRef::id, Function.identity()));
        Instant now = clock.instant();
        return list.stream().map(s -> toDto(s, refs.get(s.getCurrentVersionId()), now)).toList();
    }

    public ServerDto view(McpServer server) {
        return views(List.of(server)).get(0);
    }

    static ServerDto toDto(McpServer s, VersionRef version, Instant now) {
        Long uptime = null;
        if ((s.getStatus() == McpServer.Status.RUNNING || s.getStatus() == McpServer.Status.UNHEALTHY)
                && s.getStartedAt() != null) {
            uptime = Math.max(0, Duration.between(s.getStartedAt(), now).toSeconds());
        }
        CurrentVersion current = version == null ? null
                : new CurrentVersion(version.id(), version.versionNumber(), version.semver(), version.status());
        return new ServerDto(s.getId(), s.getProjectId(), s.getEnvironment(), s.getName(), s.getStatus(),
                s.getHealth(), s.getTransport(), current, s.getEndpointUrl(), s.getStartedAt(), s.getStoppedAt(),
                s.getLastHealthAt(), s.getLastError(), uptime, s.getIsolation());
    }

    private static String truncate(String value, int max) {
        return value.length() <= max ? value : value.substring(0, max);
    }
}
