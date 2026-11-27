package dev.mcpforge.ingest;

import dev.mcpforge.common.errors.ApiException;
import dev.mcpforge.common.security.ApiKeyScopes;
import dev.mcpforge.common.security.AuthPrincipal;
import dev.mcpforge.common.security.CurrentPrincipal;
import dev.mcpforge.ingest.IngestController.IngestEvent;
import dev.mcpforge.ingest.IngestController.IngestRequest;
import dev.mcpforge.monitoring.ExecutionEvent;
import dev.mcpforge.monitoring.ExecutionRecorder;
import dev.mcpforge.server.McpServerRepository;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import org.springframework.stereotype.Service;

/**
 * Telemetry from generated servers. Only API keys with the {@code ingest} scope that are bound to
 * a project may write, and only into that project.
 */
@Service
public class IngestService {

    public static final int MAX_EVENTS = 500;
    static final Set<String> KINDS = Set.of("tool", "resource", "prompt");
    static final Set<String> STATUSES = Set.of("SUCCESS", "ERROR", "DENIED", "TIMEOUT");
    static final Duration MAX_CLOCK_SKEW = Duration.ofMinutes(5);

    private final McpServerRepository servers;
    private final ExecutionRecorder recorder;
    private final Clock clock;

    public IngestService(McpServerRepository servers, ExecutionRecorder recorder, Clock clock) {
        this.servers = servers;
        this.recorder = recorder;
        this.clock = clock;
    }

    public int ingest(IngestRequest request) {
        AuthPrincipal principal = CurrentPrincipal.require();
        if (!principal.isApiKey() || !principal.hasScope(ApiKeyScopes.INGEST)) {
            throw ApiException.forbidden("Ingestion requires an API key with the ingest scope");
        }
        UUID projectId = principal.apiKeyProjectId();
        if (projectId == null) {
            throw ApiException.forbidden("Ingestion requires an API key bound to a project");
        }
        UUID serverId = request.serverId();
        if (serverId != null && servers.findByIdAndProjectId(serverId, projectId).isEmpty()) {
            throw ApiException.validation("serverId", "is not a server of the key's project");
        }
        Instant now = clock.instant();
        List<ExecutionEvent> events = new ArrayList<>(request.events().size());
        for (int i = 0; i < request.events().size(); i++) {
            IngestEvent e = request.events().get(i);
            String kind = e.kind() == null || e.kind().isBlank() ? "tool" : e.kind().toLowerCase(Locale.ROOT);
            if (!KINDS.contains(kind)) {
                throw ApiException.validation("events[" + i + "].kind", "must be tool, resource or prompt");
            }
            String status = e.status().toUpperCase(Locale.ROOT);
            if (!STATUSES.contains(status)) {
                throw ApiException.validation("events[" + i + "].status", "must be SUCCESS, ERROR, DENIED or TIMEOUT");
            }
            Instant at = e.timestamp() == null || e.timestamp().isAfter(now.plus(MAX_CLOCK_SKEW)) ? now : e.timestamp();
            int duration = (int) Math.min(Integer.MAX_VALUE, Math.round(e.durationMs()));
            events.add(new ExecutionEvent(projectId, serverId, kind, e.target(), status, duration, e.errorCode(),
                    e.errorMessage(), e.principal(), ExecutionEvent.SOURCE_TELEMETRY, null, e.traceId(), at));
        }
        return recorder.recordAll(events);
    }
}
