package dev.mcpforge.monitoring;

import com.fasterxml.jackson.annotation.JsonValue;
import com.fasterxml.jackson.databind.JsonNode;
import dev.mcpforge.common.errors.ApiException;
import dev.mcpforge.server.McpServer;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

public final class MonitoringDtos {

    private MonitoringDtos() {
    }

    /** Time window and bucket width of monitoring series. */
    public enum Range {
        H1("1h", Duration.ofHours(1), Duration.ofMinutes(5)),
        H24("24h", Duration.ofHours(24), Duration.ofHours(1)),
        D7("7d", Duration.ofDays(7), Duration.ofHours(6)),
        D30("30d", Duration.ofDays(30), Duration.ofDays(1));

        private final String label;
        private final Duration window;
        private final Duration bucket;

        Range(String label, Duration window, Duration bucket) {
            this.label = label;
            this.window = window;
            this.bucket = bucket;
        }

        @JsonValue
        public String label() {
            return label;
        }

        public Duration window() {
            return window;
        }

        public Duration bucket() {
            return bucket;
        }

        public static Range parse(String value) {
            if (value == null || value.isBlank()) {
                return H24;
            }
            for (Range r : values()) {
                if (r.label.equals(value)) {
                    return r;
                }
            }
            throw ApiException.validation("range", "must be one of 1h, 24h, 7d, 30d");
        }
    }

    public record SeriesPoint(Instant bucket, long executions, long errors, double avgDurationMs) {
    }

    public record MonitoringTotals(long executions, long errors, double errorRate, double avgDurationMs,
                                   double p95DurationMs, long authFailures) {
    }

    public record ToolStats(String target, String kind, long executions, long errors, double errorRate,
                            double avgDurationMs, double p95DurationMs, Instant lastExecutedAt) {
    }

    public record ExecutionLogDto(long id, UUID projectId, UUID serverId, String kind, String target, String status,
                                  int durationMs, String errorCode, String errorMessage, String principal,
                                  String source, JsonNode argumentsPreview, String traceId, Instant createdAt) {
    }

    public record ServerHealth(UUID serverId, String environment, McpServer.Status status, String health,
                               Long uptimeSeconds, Double memoryMb, Double cpuPercent, Instant lastHealthAt) {
    }

    public record ProjectMonitoring(Range range, MonitoringTotals totals, List<SeriesPoint> series,
                                    List<ToolStats> tools, List<ExecutionLogDto> recentErrors,
                                    List<ServerHealth> servers) {
    }

    public record ProjectStat(UUID projectId, String projectName, long executions, long errors,
                              double avgDurationMs, McpServer.Status serverStatus) {
    }

    public record OverviewServer(UUID serverId, UUID projectId, String projectName, String environment,
                                 McpServer.Status status, String health, Instant lastHealthAt) {
    }

    public record MonitoringOverview(Range range, MonitoringTotals totals, List<SeriesPoint> series,
                                     List<ExecutionLogDto> recentErrors, List<ProjectStat> projects,
                                     List<OverviewServer> servers) {
    }
}
