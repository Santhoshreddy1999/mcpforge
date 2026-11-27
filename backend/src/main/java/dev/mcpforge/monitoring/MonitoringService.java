package dev.mcpforge.monitoring;

import com.fasterxml.jackson.databind.JsonNode;
import dev.mcpforge.common.errors.ApiException;
import dev.mcpforge.common.pagination.PageQuery;
import dev.mcpforge.common.pagination.PageResponse;
import dev.mcpforge.common.security.CurrentPrincipal;
import dev.mcpforge.monitoring.ExecutionQueries.ExecutionFilter;
import dev.mcpforge.monitoring.ExecutionQueries.ProjectAggregate;
import dev.mcpforge.monitoring.MonitoringDtos.ExecutionLogDto;
import dev.mcpforge.monitoring.MonitoringDtos.MonitoringOverview;
import dev.mcpforge.monitoring.MonitoringDtos.OverviewServer;
import dev.mcpforge.monitoring.MonitoringDtos.ProjectMonitoring;
import dev.mcpforge.monitoring.MonitoringDtos.ProjectStat;
import dev.mcpforge.monitoring.MonitoringDtos.Range;
import dev.mcpforge.monitoring.MonitoringDtos.ServerHealth;
import dev.mcpforge.project.Project;
import dev.mcpforge.project.ProjectAccessService;
import dev.mcpforge.project.ProjectRole;
import dev.mcpforge.server.McpServer;
import dev.mcpforge.server.McpServerRepository;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class MonitoringService {

    static final Set<String> STATUSES = Set.of("SUCCESS", "ERROR", "DENIED", "TIMEOUT");
    static final Set<String> SOURCES = Set.of("playground", "runtime", "telemetry", "test");
    /** Preference when summarizing several servers of one project. */
    static final List<McpServer.Status> STATUS_ORDER = List.of(McpServer.Status.RUNNING, McpServer.Status.UNHEALTHY,
            McpServer.Status.STARTING, McpServer.Status.BUILDING, McpServer.Status.STOPPING, McpServer.Status.FAILED,
            McpServer.Status.STOPPED);

    private final ExecutionQueries queries;
    private final ProjectAccessService access;
    private final McpServerRepository servers;
    private final Clock clock;

    public MonitoringService(ExecutionQueries queries, ProjectAccessService access, McpServerRepository servers,
                             Clock clock) {
        this.queries = queries;
        this.access = access;
        this.servers = servers;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public ProjectMonitoring project(UUID projectId, String rangeValue) {
        Range range = Range.parse(rangeValue);
        access.require(projectId, ProjectRole.VIEWER);
        Instant now = clock.instant();
        Instant from = now.minus(range.window());
        List<UUID> ids = List.of(projectId);
        List<ServerHealth> health = servers.findByProjectIdOrderByEnvironmentAsc(projectId).stream()
                .map(s -> new ServerHealth(s.getId(), s.getEnvironment(), s.getStatus(), s.getHealth().name(),
                        uptime(s, now), number(s.getResourceUsage(), "memoryMb"),
                        number(s.getResourceUsage(), "cpuPercent"), s.getLastHealthAt()))
                .toList();
        return new ProjectMonitoring(range, queries.totals(ids, from), queries.series(ids, from, now, range.bucket()),
                queries.toolStats(projectId, from, 100), queries.recentErrors(ids, from, 10), health);
    }

    @Transactional(readOnly = true)
    public MonitoringOverview overview(UUID organizationId, String rangeValue) {
        Range range = Range.parse(rangeValue);
        List<Project> projects = access.visibleProjects(CurrentPrincipal.require(), organizationId);
        Instant now = clock.instant();
        Instant from = now.minus(range.window());
        List<UUID> ids = projects.stream().map(Project::getId).toList();
        Map<UUID, Project> byId = projects.stream().collect(Collectors.toMap(Project::getId, Function.identity()));
        List<McpServer> serverList = ids.isEmpty() ? List.of() : servers.findByProjectIdIn(ids);
        Map<UUID, List<McpServer>> serversByProject = serverList.stream()
                .collect(Collectors.groupingBy(McpServer::getProjectId));
        Map<UUID, ProjectAggregate> aggregates = queries.perProject(ids, from);
        List<ProjectStat> stats = projects.stream().map(p -> {
                    ProjectAggregate a = aggregates.getOrDefault(p.getId(), new ProjectAggregate(0, 0, 0));
                    return new ProjectStat(p.getId(), p.getName(), a.executions(), a.errors(), a.avgDurationMs(),
                            summarize(serversByProject.getOrDefault(p.getId(), List.of())));
                })
                .sorted(Comparator.comparingLong(ProjectStat::executions).reversed()
                        .thenComparing(ProjectStat::projectName, String.CASE_INSENSITIVE_ORDER))
                .toList();
        List<OverviewServer> overviewServers = serverList.stream()
                .sorted(Comparator.comparing((McpServer s) -> byId.get(s.getProjectId()).getName(),
                        String.CASE_INSENSITIVE_ORDER).thenComparing(McpServer::getEnvironment))
                .map(s -> new OverviewServer(s.getId(), s.getProjectId(), byId.get(s.getProjectId()).getName(),
                        s.getEnvironment(), s.getStatus(), s.getHealth().name(), s.getLastHealthAt()))
                .toList();
        return new MonitoringOverview(range, queries.totals(ids, from),
                queries.series(ids, from, now, range.bucket()), queries.recentErrors(ids, from, 10), stats,
                overviewServers);
    }

    @Transactional(readOnly = true)
    public PageResponse<ExecutionLogDto> executions(UUID projectId, String status, String target, String source,
                                                    Integer page, Integer size) {
        access.require(projectId, ProjectRole.VIEWER);
        PageQuery query = PageQuery.of(page, size);
        String normalizedStatus = blank(status) ? null : status.toUpperCase(Locale.ROOT);
        if (normalizedStatus != null && !STATUSES.contains(normalizedStatus)) {
            throw ApiException.validation("status", "must be one of SUCCESS, ERROR, DENIED, TIMEOUT");
        }
        String normalizedSource = blank(source) ? null : source.toLowerCase(Locale.ROOT);
        if (normalizedSource != null && !SOURCES.contains(normalizedSource)) {
            throw ApiException.validation("source", "must be one of playground, runtime, telemetry, test");
        }
        ExecutionFilter filter = new ExecutionFilter(normalizedStatus, blank(target) ? null : target.strip(),
                normalizedSource);
        long total = queries.count(projectId, filter);
        List<ExecutionLogDto> items = total == 0 ? List.of()
                : queries.page(projectId, filter, query.offset(), query.size());
        return PageResponse.of(items, query, total);
    }

    static McpServer.Status summarize(List<McpServer> list) {
        return list.stream().map(McpServer::getStatus).min(Comparator.comparingInt(STATUS_ORDER::indexOf))
                .orElse(null);
    }

    private static Long uptime(McpServer s, Instant now) {
        if ((s.getStatus() == McpServer.Status.RUNNING || s.getStatus() == McpServer.Status.UNHEALTHY)
                && s.getStartedAt() != null) {
            return Math.max(0, Duration.between(s.getStartedAt(), now).toSeconds());
        }
        return null;
    }

    private static Double number(JsonNode node, String field) {
        return node != null && node.path(field).isNumber() ? node.get(field).asDouble() : null;
    }

    private static boolean blank(String value) {
        return value == null || value.isBlank();
    }
}
