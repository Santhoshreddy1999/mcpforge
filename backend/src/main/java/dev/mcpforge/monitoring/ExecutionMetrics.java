package dev.mcpforge.monitoring;

import dev.mcpforge.server.McpServer;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import java.time.Duration;
import java.util.EnumMap;
import java.util.Map;
import java.util.concurrent.atomic.AtomicLong;
import org.springframework.stereotype.Component;

/**
 * Prometheus metrics for recorded executions ({@code mcpforge_executions_total{project,target,status}},
 * {@code mcpforge_execution_duration_seconds}) and sandbox servers ({@code mcpforge_servers{status}}).
 */
@Component
public class ExecutionMetrics {

    private final MeterRegistry registry;
    private final Map<McpServer.Status, AtomicLong> serverCounts = new EnumMap<>(McpServer.Status.class);

    public ExecutionMetrics(MeterRegistry registry) {
        this.registry = registry;
        for (McpServer.Status status : McpServer.Status.values()) {
            AtomicLong count = new AtomicLong();
            serverCounts.put(status, count);
            Gauge.builder("mcpforge.servers", count, AtomicLong::get)
                    .description("Sandbox servers by status")
                    .tag("status", status.name())
                    .register(registry);
        }
    }

    public void observe(ExecutionEvent event) {
        String project = event.projectId().toString();
        Counter.builder("mcpforge.executions")
                .description("Recorded MCP executions")
                .tag("project", project)
                .tag("target", event.target())
                .tag("status", event.status())
                .register(registry)
                .increment();
        Timer.builder("mcpforge.execution.duration")
                .description("Duration of recorded MCP executions")
                .tag("project", project)
                .tag("target", event.target())
                .register(registry)
                .record(Duration.ofMillis(Math.max(0, event.durationMs())));
    }

    public void updateServerCounts(Map<McpServer.Status, Long> counts) {
        serverCounts.forEach((status, value) -> value.set(counts.getOrDefault(status, 0L)));
    }
}
