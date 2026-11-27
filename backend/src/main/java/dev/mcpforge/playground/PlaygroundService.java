package dev.mcpforge.playground;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.mcpforge.audit.AuditRecord;
import dev.mcpforge.audit.AuditService;
import dev.mcpforge.client.RuntimeClient;
import dev.mcpforge.client.ServiceErrorException;
import dev.mcpforge.client.ServiceUnavailableException;
import dev.mcpforge.common.errors.ApiException;
import dev.mcpforge.common.json.Json;
import dev.mcpforge.common.net.SsrfGuard;
import dev.mcpforge.common.security.AuthPrincipal;
import dev.mcpforge.common.security.CurrentPrincipal;
import dev.mcpforge.manifest.EnvRequirementService;
import dev.mcpforge.monitoring.ExecutionEvent;
import dev.mcpforge.monitoring.ExecutionRecorder;
import dev.mcpforge.playground.PlaygroundDtos.CreateSessionRequest;
import dev.mcpforge.project.Project;
import dev.mcpforge.project.ProjectAccess;
import dev.mcpforge.project.ProjectAccessService;
import dev.mcpforge.project.ProjectRole;
import dev.mcpforge.server.LaunchPlanner;
import dev.mcpforge.server.McpServer;
import dev.mcpforge.server.McpServerRepository;
import dev.mcpforge.server.ServerService;
import dev.mcpforge.tool.Tool;
import dev.mcpforge.tool.ToolRepository;
import java.net.URI;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Supplier;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

/**
 * MCP inspector sessions hosted by the runtime. Sessions are owned by the principal that opened
 * them, tracked in memory and closed after 30 minutes without use. Calls are recorded as
 * executions ({@code source=playground}) and audited ({@code playground.call}).
 */
@Service
public class PlaygroundService {

    private static final Logger log = LoggerFactory.getLogger(PlaygroundService.class);

    static final Duration IDLE_TIMEOUT = Duration.ofMinutes(30);
    static final int MAX_SESSIONS_PER_PRINCIPAL = 20;
    static final int MAX_HEADERS = 20;
    static final int MAX_HEADER_VALUE = 4096;
    static final Set<String> TRANSPORTS = Set.of("streamable-http", "sse");
    private static final Pattern HEADER_NAME = Pattern.compile("^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$");

    record Session(String id, String ownerKey, UUID organizationId, UUID projectId, UUID serverId, String kind,
                   AtomicReference<Instant> lastUsed) {
    }

    private final Map<String, Session> sessions = new ConcurrentHashMap<>();

    private final RuntimeClient runtime;
    private final ProjectAccessService access;
    private final McpServerRepository servers;
    private final ServerService serverService;
    private final ToolRepository tools;
    private final SsrfGuard ssrf;
    private final ExecutionRecorder recorder;
    private final AuditService audit;
    private final Clock clock;

    public PlaygroundService(RuntimeClient runtime, ProjectAccessService access, McpServerRepository servers,
                             ServerService serverService, ToolRepository tools, SsrfGuard ssrf,
                             ExecutionRecorder recorder, AuditService audit, Clock clock) {
        this.runtime = runtime;
        this.access = access;
        this.servers = servers;
        this.serverService = serverService;
        this.tools = tools;
        this.ssrf = ssrf;
        this.recorder = recorder;
        this.audit = audit;
        this.clock = clock;
    }

    public JsonNode create(CreateSessionRequest request) {
        AuthPrincipal principal = CurrentPrincipal.require();
        boolean remote = request.url() != null && !request.url().isBlank();
        if (!remote && request.projectId() == null && request.serverId() == null) {
            throw ApiException.validation("Provide projectId or serverId for a managed server, or url for a "
                    + "remote server");
        }
        JsonNode info;
        Session session;
        if (remote) {
            UUID organizationId;
            UUID projectId = request.projectId();
            if (projectId != null) {
                organizationId = access.require(projectId, ProjectRole.OPERATOR).organizationId();
            } else {
                organizationId = operatorOrganization(principal);
            }
            URI uri = ssrf.check(request.url());
            String transport = request.transport() == null || request.transport().isBlank() ? "streamable-http"
                    : request.transport();
            if (!TRANSPORTS.contains(transport)) {
                throw ApiException.validation("transport", "must be streamable-http or sse");
            }
            ObjectNode target = Json.object();
            target.put("url", uri.toString());
            target.put("transport", transport);
            target.set("headers", headers(request.headers()));
            info = runtime.createSession(target, ssrf.allowPrivateNetworks());
            session = register(info, principal, organizationId, projectId, null, "remote");
            audit.record(AuditRecord.of("playground.session").project(organizationId, projectId)
                    .target("playground_session", session.id())
                    .meta("kind", "remote")
                    .meta("url", displayUrl(uri))
                    .meta("transport", transport));
        } else {
            McpServer server = managedServer(request);
            ProjectAccess pa = access.require(server.getProjectId(), ProjectRole.OPERATOR);
            info = runtime.createSession(managedTarget(server), false);
            session = register(info, principal, pa.organizationId(), server.getProjectId(), server.getId(), "managed");
            audit.record(AuditRecord.of("playground.session").project(pa.organizationId(), server.getProjectId())
                    .target("playground_session", session.id())
                    .meta("kind", "managed")
                    .meta("serverId", server.getId())
                    .meta("environment", server.getEnvironment()));
        }
        return info;
    }

    public JsonNode catalog(String sessionId) {
        Session s = require(sessionId);
        return call(s, () -> runtime.catalog(s.id()));
    }

    public JsonNode callTool(String sessionId, String name, JsonNode arguments) {
        Session s = require(sessionId);
        return execute(s, ExecutionEvent.SOURCE_PLAYGROUND, "tool", name, arguments,
                () -> runtime.callTool(s.id(), name, arguments, null));
    }

    public JsonNode readResource(String sessionId, String uri) {
        Session s = require(sessionId);
        return execute(s, ExecutionEvent.SOURCE_PLAYGROUND, "resource", uri, null,
                () -> runtime.readResource(s.id(), uri));
    }

    public JsonNode getPrompt(String sessionId, String name, JsonNode arguments) {
        Session s = require(sessionId);
        return execute(s, ExecutionEvent.SOURCE_PLAYGROUND, "prompt", name, arguments,
                () -> runtime.getPrompt(s.id(), name, arguments));
    }

    public JsonNode ping(String sessionId) {
        Session s = require(sessionId);
        return call(s, () -> runtime.ping(s.id()));
    }

    public JsonNode trace(String sessionId, Integer after) {
        Session s = require(sessionId);
        return call(s, () -> runtime.trace(s.id(), after));
    }

    public void delete(String sessionId) {
        Session s = require(sessionId);
        sessions.remove(s.id());
        closeQuietly(s.id());
    }

    /** Runs one tool against the running server of an environment through a throwaway session. */
    public JsonNode testTool(UUID projectId, UUID toolId, JsonNode arguments, String environment) {
        ProjectAccess pa = access.require(projectId, ProjectRole.OPERATOR);
        Tool tool = tools.findByIdAndProjectId(toolId, projectId).orElseThrow(() -> ApiException.notFound("Tool"));
        String env = environment == null || environment.isBlank()
                ? EnvRequirementService.DEFAULT_ENVIRONMENT : environment;
        McpServer server = servers.findByProjectIdAndEnvironment(projectId, env).filter(PlaygroundService::running)
                .orElseThrow(() -> ApiException.serverNotRunning("No server is running for environment '" + env
                        + "'; start one first"));
        JsonNode info = runtime.createSession(managedTarget(server), false);
        String sid = info.path("sessionId").asText();
        Session s = new Session(sid, pa.principal().key(), pa.organizationId(), projectId, server.getId(), "managed",
                new AtomicReference<>(clock.instant()));
        try {
            return execute(s, ExecutionEvent.SOURCE_TEST, "tool", tool.getName(), arguments,
                    () -> runtime.callTool(sid, tool.getName(), arguments, null));
        } finally {
            closeQuietly(sid);
        }
    }

    /** Closes sessions idle for longer than the timeout (scheduled). */
    public int expireIdle() {
        Instant cutoff = clock.instant().minus(IDLE_TIMEOUT);
        int closed = 0;
        for (Session s : sessions.values()) {
            if (s.lastUsed().get().isBefore(cutoff) && sessions.remove(s.id(), s)) {
                closeQuietly(s.id());
                closed++;
            }
        }
        return closed;
    }

    int sessionCount() {
        return sessions.size();
    }

    private Session register(JsonNode info, AuthPrincipal principal, UUID organizationId, UUID projectId,
                             UUID serverId, String kind) {
        String sid = info.path("sessionId").asText(null);
        if (sid == null || sid.isBlank()) {
            throw ApiException.unprocessable("upstream_error", "The runtime did not return a session id");
        }
        List<Session> owned = sessions.values().stream().filter(s -> s.ownerKey().equals(principal.key()))
                .sorted(Comparator.comparing(s -> s.lastUsed().get())).toList();
        for (int i = 0; i <= owned.size() - MAX_SESSIONS_PER_PRINCIPAL; i++) {
            if (sessions.remove(owned.get(i).id(), owned.get(i))) {
                closeQuietly(owned.get(i).id());
            }
        }
        Session session = new Session(sid, principal.key(), organizationId, projectId, serverId, kind,
                new AtomicReference<>(clock.instant()));
        sessions.put(sid, session);
        return session;
    }

    private Session require(String sessionId) {
        AuthPrincipal principal = CurrentPrincipal.require();
        Session s = sessionId == null ? null : sessions.get(sessionId);
        if (s == null || !s.ownerKey().equals(principal.key())) {
            throw ApiException.notFound("Playground session");
        }
        Instant now = clock.instant();
        if (s.lastUsed().get().isBefore(now.minus(IDLE_TIMEOUT))) {
            if (sessions.remove(s.id(), s)) {
                closeQuietly(s.id());
            }
            throw ApiException.notFound("Playground session");
        }
        if (s.projectId() != null) {
            access.require(s.projectId(), ProjectRole.OPERATOR);
        }
        s.lastUsed().set(now);
        return s;
    }

    private JsonNode call(Session s, Supplier<JsonNode> operation) {
        try {
            return operation.get();
        } catch (ServiceErrorException e) {
            if (e.status() == 404) {
                sessions.remove(s.id(), s);
                throw ApiException.notFound("Playground session");
            }
            throw e;
        }
    }

    private JsonNode execute(Session s, String source, String kind, String target, JsonNode arguments,
                             Supplier<JsonNode> operation) {
        long started = System.nanoTime();
        JsonNode result;
        try {
            result = call(s, operation);
        } catch (ServiceErrorException e) {
            String status = e.status() == 504 ? "TIMEOUT" : "ERROR";
            int duration = (int) Duration.ofNanos(System.nanoTime() - started).toMillis();
            recordExecution(s, source, kind, target, status, duration, e.code(), e.getMessage(), arguments);
            auditCall(s, source, kind, target, status, duration, AuditRecord.Outcome.FAILURE);
            throw e;
        }
        JsonNode error = result.path("error");
        boolean isError = result.path("isError").asBoolean(false);
        boolean ok = result.path("ok").asBoolean(!isError && !error.isObject());
        String errorCode = error.isObject() ? Json.text(error, "code") : null;
        String status = ok && !isError ? "SUCCESS" : "timeout".equalsIgnoreCase(errorCode) ? "TIMEOUT" : "ERROR";
        int duration = result.path("durationMs").isNumber() ? (int) Math.round(result.get("durationMs").asDouble())
                : (int) Duration.ofNanos(System.nanoTime() - started).toMillis();
        recordExecution(s, source, kind, target, status, duration, errorCode,
                error.isObject() ? Json.text(error, "message") : null, arguments);
        auditCall(s, source, kind, target, status, duration, AuditRecord.Outcome.SUCCESS);
        return result;
    }

    private void recordExecution(Session s, String source, String kind, String target, String status, int duration,
                                 String errorCode, String errorMessage, JsonNode arguments) {
        if (s.projectId() == null) {
            return;
        }
        String principal = CurrentPrincipal.optional().map(AuthPrincipal::label).orElse(null);
        try {
            recorder.record(new ExecutionEvent(s.projectId(), s.serverId(), kind, target, status, duration, errorCode,
                    errorMessage, principal, source, arguments == null ? null : arguments, null, clock.instant()));
        } catch (RuntimeException e) {
            log.warn("Could not record playground execution: {}", e.getMessage());
        }
    }

    private void auditCall(Session s, String source, String kind, String target, String status, int duration,
                           AuditRecord.Outcome outcome) {
        audit.recordIndependently(AuditRecord.of("playground.call").project(s.organizationId(), s.projectId())
                .target(kind, target)
                .outcome(outcome)
                .meta("session", s.kind())
                .meta("serverId", s.serverId())
                .meta("source", source)
                .meta("status", status)
                .meta("durationMs", duration));
    }

    private McpServer managedServer(CreateSessionRequest request) {
        if (request.serverId() != null) {
            McpServer server = servers.findById(request.serverId())
                    .filter(s -> request.projectId() == null || request.projectId().equals(s.getProjectId()))
                    .orElseThrow(() -> ApiException.notFound("Server"));
            access.require(server.getProjectId(), ProjectRole.OPERATOR);
            if (!running(server)) {
                throw ApiException.serverNotRunning("The server is not running");
            }
            return server;
        }
        access.require(request.projectId(), ProjectRole.OPERATOR);
        return servers.findByProjectIdOrderByEnvironmentAsc(request.projectId()).stream()
                .filter(PlaygroundService::running)
                .min(Comparator.comparing((McpServer s) ->
                        !EnvRequirementService.DEFAULT_ENVIRONMENT.equals(s.getEnvironment())))
                .orElseThrow(() -> ApiException.serverNotRunning("No server of this project is running"));
    }

    private ObjectNode managedTarget(McpServer server) {
        ObjectNode target = Json.object();
        target.put("serverId", server.getId().toString());
        target.put("transport", LaunchPlanner.SANDBOX_TRANSPORT);
        ObjectNode headers = target.putObject("headers");
        serverService.accessKey(server).ifPresent(key -> headers.put("Authorization", "Bearer " + key));
        return target;
    }

    /** Remote targets require OPERATOR on at least one project of the caller's organization(s). */
    private UUID operatorOrganization(AuthPrincipal principal) {
        List<Project> visible = access.visibleProjects(principal, null);
        Map<UUID, ProjectRole> roles = access.rolesFor(principal, visible);
        return visible.stream()
                .filter(p -> roles.get(p.getId()) != null && roles.get(p.getId()).atLeast(ProjectRole.OPERATOR))
                .map(Project::getOrganizationId)
                .findFirst()
                .orElseThrow(() -> ApiException.forbidden("Remote playground targets require the OPERATOR role on "
                        + "a project of your organization"));
    }

    private static ObjectNode headers(Map<String, String> headers) {
        ObjectNode out = Json.object();
        if (headers == null) {
            return out;
        }
        if (headers.size() > MAX_HEADERS) {
            throw ApiException.validation("headers", "at most " + MAX_HEADERS + " headers are allowed");
        }
        headers.forEach((name, value) -> {
            if (name == null || !HEADER_NAME.matcher(name).matches()) {
                throw ApiException.validation("headers", "invalid header name");
            }
            if (value == null || value.length() > MAX_HEADER_VALUE || value.indexOf('\r') >= 0
                    || value.indexOf('\n') >= 0) {
                throw ApiException.validation("headers", "invalid value for header " + name);
            }
            out.put(name, value);
        });
        return out;
    }

    private static String displayUrl(URI uri) {
        return uri.getScheme() + "://" + uri.getHost() + (uri.getPort() > 0 ? ":" + uri.getPort() : "")
                + (uri.getRawPath() == null ? "" : uri.getRawPath());
    }

    private void closeQuietly(String sessionId) {
        try {
            runtime.deleteSession(sessionId);
        } catch (ServiceErrorException | ServiceUnavailableException e) {
            log.debug("Could not close inspector session {}: {}", sessionId, e.getMessage());
        }
    }

    private static boolean running(McpServer server) {
        return server.getStatus() == McpServer.Status.RUNNING || server.getStatus() == McpServer.Status.UNHEALTHY;
    }
}
