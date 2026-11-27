package dev.mcpforge.monitoring;

import dev.mcpforge.audit.AuditLogService;
import dev.mcpforge.audit.AuditQueries.AuditEventDto;
import dev.mcpforge.common.security.AuthPrincipal;
import dev.mcpforge.common.security.CurrentPrincipal;
import dev.mcpforge.deployment.DeploymentDtos.DeploymentDto;
import dev.mcpforge.deployment.DeploymentRepository;
import dev.mcpforge.deployment.DeploymentService;
import dev.mcpforge.monitoring.MonitoringDtos.MonitoringTotals;
import dev.mcpforge.monitoring.MonitoringDtos.SeriesPoint;
import dev.mcpforge.project.Project;
import dev.mcpforge.project.ProjectAccessService;
import dev.mcpforge.project.ProjectDtos.ProjectSummary;
import dev.mcpforge.project.ProjectRole;
import dev.mcpforge.project.ProjectStatsQuery;
import dev.mcpforge.project.ProjectViews;
import dev.mcpforge.server.McpServer;
import dev.mcpforge.server.McpServerRepository;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class DashboardService {

    static final Duration WINDOW = Duration.ofHours(24);
    static final int ACTIVITY_LIMIT = 15;
    static final int DEPLOYMENT_LIMIT = 5;
    static final int PROJECT_LIMIT = 6;

    public record DashboardTotals(long projects, long servers, long runningServers, long stoppedServers,
                                  long healthyServers, long unhealthyServers, long tools, long enabledTools,
                                  long executions24h, long failedExecutions24h, double errorRate24h,
                                  double avgDurationMs24h, long activeDeployments, long pendingApprovals) {
    }

    public record DashboardResponse(DashboardTotals totals, List<SeriesPoint> executionSeries,
                                    List<AuditEventDto> recentActivity, List<DeploymentDto> recentDeployments,
                                    List<ProjectSummary> projects) {
    }

    private final ProjectAccessService access;
    private final ProjectStatsQuery projectStats;
    private final ProjectViews views;
    private final McpServerRepository servers;
    private final ExecutionQueries executions;
    private final DeploymentRepository deployments;
    private final DeploymentService deploymentService;
    private final AuditLogService auditLogs;
    private final Clock clock;

    public DashboardService(ProjectAccessService access, ProjectStatsQuery projectStats, ProjectViews views,
                            McpServerRepository servers, ExecutionQueries executions,
                            DeploymentRepository deployments, DeploymentService deploymentService,
                            AuditLogService auditLogs, Clock clock) {
        this.access = access;
        this.projectStats = projectStats;
        this.views = views;
        this.servers = servers;
        this.executions = executions;
        this.deployments = deployments;
        this.deploymentService = deploymentService;
        this.auditLogs = auditLogs;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public DashboardResponse dashboard(UUID organizationId) {
        AuthPrincipal principal = CurrentPrincipal.require();
        List<Project> projects = access.visibleProjects(principal, organizationId);
        List<UUID> ids = projects.stream().map(Project::getId).toList();
        Map<UUID, ProjectRole> roles = access.rolesFor(principal, projects);
        Instant now = clock.instant();
        Instant from = now.minus(WINDOW);

        long tools = 0;
        long enabledTools = 0;
        long pending = 0;
        for (ProjectStatsQuery.Stats s : projectStats.load(ids).values()) {
            tools += s.tools();
            enabledTools += s.enabledTools();
            pending += s.pendingApprovals();
        }
        List<McpServer> serverList = ids.isEmpty() ? List.of() : servers.findByProjectIdIn(ids);
        long running = serverList.stream().filter(DashboardService::isUp).count();
        long stopped = serverList.stream().filter(s -> s.getStatus() == McpServer.Status.STOPPED
                || s.getStatus() == McpServer.Status.FAILED).count();
        long healthy = serverList.stream().filter(s -> s.getStatus() == McpServer.Status.RUNNING
                && s.getHealth() == McpServer.Health.HEALTHY).count();
        long unhealthy = serverList.stream().filter(s -> s.getStatus() == McpServer.Status.UNHEALTHY
                || s.getStatus() == McpServer.Status.FAILED
                || (s.getStatus() == McpServer.Status.RUNNING && s.getHealth() == McpServer.Health.UNHEALTHY))
                .count();
        MonitoringTotals execTotals = executions.totals(ids, from);
        long activeDeployments = ids.isEmpty() ? 0
                : deployments.countByProjectIdInAndStatusIn(ids, DeploymentService.ACTIVE);
        DashboardTotals totals = new DashboardTotals(projects.size(), serverList.size(), running, stopped, healthy,
                unhealthy, tools, enabledTools, execTotals.executions(), execTotals.errors(), execTotals.errorRate(),
                execTotals.avgDurationMs(), activeDeployments, pending);

        List<Project> recentProjects = projects.stream()
                .sorted(Comparator.comparing(Project::getUpdatedAt, Comparator.nullsLast(Comparator.reverseOrder())))
                .limit(PROJECT_LIMIT)
                .toList();
        return new DashboardResponse(totals, executions.series(ids, from, now, Duration.ofHours(1)),
                activity(ids, roles), deploymentService.recent(ids, DEPLOYMENT_LIMIT),
                views.summaries(recentProjects, roles));
    }

    /** Project editors see the activity of their projects; client IP addresses only reach admins. */
    private List<AuditEventDto> activity(List<UUID> ids, Map<UUID, ProjectRole> roles) {
        List<UUID> readable = ids.stream()
                .filter(id -> roles.get(id) != null && roles.get(id).atLeast(ProjectRole.EDITOR))
                .toList();
        return auditLogs.recent(readable, ACTIVITY_LIMIT).stream()
                .map(e -> roles.get(e.projectId()) == ProjectRole.ADMIN ? e
                        : new AuditEventDto(e.id(), e.organizationId(), e.projectId(), e.projectName(), e.actor(),
                        e.action(), e.targetType(), e.targetId(), e.outcome(), e.metadata(), null, e.createdAt()))
                .toList();
    }

    private static boolean isUp(McpServer s) {
        return s.getStatus() == McpServer.Status.RUNNING || s.getStatus() == McpServer.Status.UNHEALTHY;
    }
}
