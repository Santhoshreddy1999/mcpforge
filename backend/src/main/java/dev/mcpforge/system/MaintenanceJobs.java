package dev.mcpforge.system;

import dev.mcpforge.auth.RefreshTokenService;
import dev.mcpforge.config.McpforgeProperties;
import dev.mcpforge.deployment.DeploymentService;
import dev.mcpforge.monitoring.ExecutionMetrics;
import dev.mcpforge.monitoring.ExecutionQueries;
import dev.mcpforge.playground.PlaygroundService;
import dev.mcpforge.server.McpServer;
import dev.mcpforge.server.McpServerRepository;
import dev.mcpforge.server.ServerService;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.EnumMap;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Background work: server status refresh (30 s), playground session expiry, execution log
 * retention and expired refresh token cleanup. Disabled with {@code mcpforge.jobs.enabled=false}.
 * Every instance runs the jobs; they are idempotent.
 */
@Component
@ConditionalOnProperty(prefix = "mcpforge.jobs", name = "enabled", havingValue = "true", matchIfMissing = true)
public class MaintenanceJobs {

    private static final Logger log = LoggerFactory.getLogger(MaintenanceJobs.class);

    private final ServerService serverService;
    private final DeploymentService deploymentService;
    private final McpServerRepository servers;
    private final ExecutionMetrics metrics;
    private final PlaygroundService playground;
    private final ExecutionQueries executions;
    private final RefreshTokenService refreshTokens;
    private final McpforgeProperties properties;
    private final Clock clock;

    public MaintenanceJobs(ServerService serverService, DeploymentService deploymentService,
                           McpServerRepository servers, ExecutionMetrics metrics, PlaygroundService playground,
                           ExecutionQueries executions, RefreshTokenService refreshTokens,
                           McpforgeProperties properties, Clock clock) {
        this.serverService = serverService;
        this.deploymentService = deploymentService;
        this.servers = servers;
        this.metrics = metrics;
        this.playground = playground;
        this.executions = executions;
        this.refreshTokens = refreshTokens;
        this.properties = properties;
        this.clock = clock;
    }

    @Scheduled(initialDelay = 5_000, fixedDelay = 30_000)
    public void refreshServers() {
        try {
            serverService.refreshActive();
            deploymentService.syncDocker();
        } catch (RuntimeException e) {
            log.warn("Server status refresh failed: {}", e.toString());
        }
        try {
            Map<McpServer.Status, Long> counts = new EnumMap<>(McpServer.Status.class);
            for (Object[] row : servers.countByStatus()) {
                counts.put((McpServer.Status) row[0], (Long) row[1]);
            }
            metrics.updateServerCounts(counts);
        } catch (RuntimeException e) {
            log.warn("Server gauge update failed: {}", e.toString());
        }
    }

    @Scheduled(initialDelay = 60_000, fixedDelay = 60_000)
    public void expirePlaygroundSessions() {
        try {
            int expired = playground.expireIdle();
            if (expired > 0) {
                log.debug("Closed {} idle playground session(s)", expired);
            }
        } catch (RuntimeException e) {
            log.warn("Playground session expiry failed: {}", e.toString());
        }
    }

    @Scheduled(cron = "0 17 3 * * *", zone = "UTC")
    public void retention() {
        Instant now = clock.instant();
        try {
            int days = Math.max(1, properties.executionRetentionDays());
            int removed = executions.deleteOlderThan(now.minus(Duration.ofDays(days)));
            if (removed > 0) {
                log.info("Removed {} execution log record(s) older than {} days", removed, days);
            }
        } catch (RuntimeException e) {
            log.warn("Execution log retention failed: {}", e.toString());
        }
        try {
            refreshTokens.purgeExpired(now);
        } catch (RuntimeException e) {
            log.warn("Refresh token cleanup failed: {}", e.toString());
        }
    }
}
