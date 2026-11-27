package dev.mcpforge.monitoring;

import dev.mcpforge.common.json.JsonSupport;
import dev.mcpforge.common.redaction.Redactor;
import java.sql.Types;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/** Appends execution records (redacted and truncated to the column limits) and updates metrics. */
@Component
public class ExecutionRecorder {

    private static final String INSERT = """
            INSERT INTO execution_logs (project_id, server_id, kind, target, status, duration_ms, error_code,
                                        error_message, principal, source, arguments_preview, trace_id, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CAST(? AS jsonb), ?, ?)
            """;

    private final JdbcTemplate jdbc;
    private final JsonSupport json;
    private final Redactor redactor;
    private final ExecutionMetrics metrics;

    public ExecutionRecorder(JdbcTemplate jdbc, JsonSupport json, Redactor redactor, ExecutionMetrics metrics) {
        this.jdbc = jdbc;
        this.json = json;
        this.redactor = redactor;
        this.metrics = metrics;
    }

    public void record(ExecutionEvent event) {
        recordAll(List.of(event));
    }

    public int recordAll(List<ExecutionEvent> events) {
        if (events.isEmpty()) {
            return 0;
        }
        Instant now = Instant.now();
        jdbc.batchUpdate(INSERT, events, 250, (ps, e) -> {
            ps.setObject(1, e.projectId(), Types.OTHER);
            ps.setObject(2, e.serverId(), Types.OTHER);
            ps.setString(3, e.kind() == null ? "tool" : e.kind());
            ps.setString(4, truncate(e.target(), 500));
            ps.setString(5, e.status());
            ps.setInt(6, Math.max(0, e.durationMs()));
            ps.setString(7, truncate(e.errorCode(), 64));
            ps.setString(8, truncate(e.errorMessage() == null ? null : redactor.redact(e.errorMessage()), 2000));
            ps.setString(9, truncate(e.principal(), 200));
            ps.setString(10, e.source());
            ps.setString(11, e.argumentsPreview() == null ? null : json.toJson(redactor.preview(e.argumentsPreview())));
            ps.setString(12, truncate(e.traceId(), 64));
            ps.setObject(13, OffsetDateTime.ofInstant(e.createdAt() == null ? now : e.createdAt(), ZoneOffset.UTC));
        });
        events.forEach(metrics::observe);
        return events.size();
    }

    private static String truncate(String value, int max) {
        return value == null || value.length() <= max ? value : value.substring(0, max);
    }
}
