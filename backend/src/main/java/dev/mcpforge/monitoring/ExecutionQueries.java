package dev.mcpforge.monitoring;

import com.fasterxml.jackson.databind.JsonNode;
import dev.mcpforge.common.json.JsonSupport;
import dev.mcpforge.monitoring.MonitoringDtos.ExecutionLogDto;
import dev.mcpforge.monitoring.MonitoringDtos.MonitoringTotals;
import dev.mcpforge.monitoring.MonitoringDtos.SeriesPoint;
import dev.mcpforge.monitoring.MonitoringDtos.ToolStats;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

/** Aggregations over {@code execution_logs}. Errors are executions whose status is not SUCCESS. */
@Repository
public class ExecutionQueries {

    /** Origin of time buckets; buckets align to UTC midnight. */
    static final Instant BUCKET_ORIGIN = Instant.parse("2000-01-01T00:00:00Z");

    private static final String COLUMNS = "id, project_id, server_id, kind, target, status, duration_ms, error_code, "
            + "error_message, principal, source, arguments_preview, trace_id, created_at";

    public record ProjectAggregate(long executions, long errors, double avgDurationMs) {
    }

    public record ExecutionFilter(String status, String target, String source) {
    }

    private final NamedParameterJdbcTemplate jdbc;
    private final JsonSupport json;

    public ExecutionQueries(NamedParameterJdbcTemplate jdbc, JsonSupport json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    public MonitoringTotals totals(Collection<UUID> projectIds, Instant from) {
        if (projectIds.isEmpty()) {
            return new MonitoringTotals(0, 0, 0, 0, 0, 0);
        }
        String sql = """
                SELECT count(*) AS executions,
                       count(*) FILTER (WHERE status <> 'SUCCESS') AS errors,
                       coalesce(avg(duration_ms), 0) AS avg_ms,
                       coalesce(percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms), 0) AS p95_ms,
                       count(*) FILTER (WHERE status = 'DENIED') AS auth_failures
                FROM execution_logs
                WHERE project_id IN (:ids) AND created_at >= :from
                """;
        return jdbc.queryForObject(sql, params(projectIds, from), (rs, i) -> {
            long executions = rs.getLong("executions");
            long errors = rs.getLong("errors");
            return new MonitoringTotals(executions, errors, rate(errors, executions), round(rs.getDouble("avg_ms")),
                    round(rs.getDouble("p95_ms")), rs.getLong("auth_failures"));
        });
    }

    /** Gap-free series from the bucket containing {@code from} up to {@code to}. */
    public List<SeriesPoint> series(Collection<UUID> projectIds, Instant from, Instant to, Duration bucket) {
        Map<Instant, SeriesPoint> found = new HashMap<>();
        if (!projectIds.isEmpty()) {
            String sql = """
                    SELECT date_bin(CAST(:bucket AS interval), created_at, TIMESTAMPTZ '2000-01-01 00:00:00+00') AS bucket,
                           count(*) AS executions,
                           count(*) FILTER (WHERE status <> 'SUCCESS') AS errors,
                           coalesce(avg(duration_ms), 0) AS avg_ms
                    FROM execution_logs
                    WHERE project_id IN (:ids) AND created_at >= :from
                    GROUP BY 1
                    """;
            MapSqlParameterSource params = params(projectIds, alignDown(from, bucket))
                    .addValue("bucket", bucket.toSeconds() + " seconds");
            jdbc.query(sql, params, rs -> {
                Instant b = instant(rs, "bucket");
                found.put(b, new SeriesPoint(b, rs.getLong("executions"), rs.getLong("errors"),
                        round(rs.getDouble("avg_ms"))));
            });
        }
        List<SeriesPoint> series = new ArrayList<>();
        for (Instant b = alignDown(from, bucket); !b.isAfter(to); b = b.plus(bucket)) {
            SeriesPoint point = found.get(b);
            series.add(point != null ? point : new SeriesPoint(b, 0, 0, 0));
        }
        return series;
    }

    public List<ToolStats> toolStats(UUID projectId, Instant from, int limit) {
        String sql = """
                SELECT target, kind, count(*) AS executions,
                       count(*) FILTER (WHERE status <> 'SUCCESS') AS errors,
                       coalesce(avg(duration_ms), 0) AS avg_ms,
                       coalesce(percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms), 0) AS p95_ms,
                       max(created_at) AS last_at
                FROM execution_logs
                WHERE project_id = :projectId AND created_at >= :from
                GROUP BY target, kind
                ORDER BY count(*) DESC, target
                LIMIT :limit
                """;
        MapSqlParameterSource params = new MapSqlParameterSource("projectId", projectId)
                .addValue("from", odt(from)).addValue("limit", limit);
        return jdbc.query(sql, params, (rs, i) -> {
            long executions = rs.getLong("executions");
            long errors = rs.getLong("errors");
            return new ToolStats(rs.getString("target"), rs.getString("kind"), executions, errors,
                    rate(errors, executions), round(rs.getDouble("avg_ms")), round(rs.getDouble("p95_ms")),
                    instant(rs, "last_at"));
        });
    }

    public List<ExecutionLogDto> recentErrors(Collection<UUID> projectIds, Instant from, int limit) {
        if (projectIds.isEmpty()) {
            return List.of();
        }
        String sql = "SELECT " + COLUMNS + " FROM execution_logs WHERE project_id IN (:ids) AND created_at >= :from "
                + "AND status <> 'SUCCESS' ORDER BY created_at DESC, id DESC LIMIT :limit";
        return jdbc.query(sql, params(projectIds, from).addValue("limit", limit), this::mapLog);
    }

    public Map<UUID, ProjectAggregate> perProject(Collection<UUID> projectIds, Instant from) {
        Map<UUID, ProjectAggregate> out = new HashMap<>();
        if (projectIds.isEmpty()) {
            return out;
        }
        String sql = """
                SELECT project_id, count(*) AS executions,
                       count(*) FILTER (WHERE status <> 'SUCCESS') AS errors,
                       coalesce(avg(duration_ms), 0) AS avg_ms
                FROM execution_logs
                WHERE project_id IN (:ids) AND created_at >= :from
                GROUP BY project_id
                """;
        jdbc.query(sql, params(projectIds, from), rs -> {
            out.put(rs.getObject("project_id", UUID.class), new ProjectAggregate(rs.getLong("executions"),
                    rs.getLong("errors"), round(rs.getDouble("avg_ms"))));
        });
        return out;
    }

    public long count(UUID projectId, ExecutionFilter filter) {
        MapSqlParameterSource params = new MapSqlParameterSource("projectId", projectId);
        Long total = jdbc.queryForObject("SELECT count(*) FROM execution_logs " + where(filter, params), params,
                Long.class);
        return total == null ? 0 : total;
    }

    public List<ExecutionLogDto> page(UUID projectId, ExecutionFilter filter, long offset, int limit) {
        MapSqlParameterSource params = new MapSqlParameterSource("projectId", projectId);
        String sql = "SELECT " + COLUMNS + " FROM execution_logs " + where(filter, params)
                + " ORDER BY created_at DESC, id DESC LIMIT :limit OFFSET :offset";
        params.addValue("limit", limit).addValue("offset", offset);
        return jdbc.query(sql, params, this::mapLog);
    }

    /** Deletes records older than {@code cutoff} in chunks; returns the number removed. */
    public int deleteOlderThan(Instant cutoff) {
        String sql = "DELETE FROM execution_logs WHERE id IN (SELECT id FROM execution_logs "
                + "WHERE created_at < :cutoff LIMIT 10000)";
        MapSqlParameterSource params = new MapSqlParameterSource("cutoff", odt(cutoff));
        int total = 0;
        int deleted;
        do {
            deleted = jdbc.update(sql, params);
            total += deleted;
        } while (deleted > 0);
        return total;
    }

    private static String where(ExecutionFilter filter, MapSqlParameterSource params) {
        StringBuilder where = new StringBuilder("WHERE project_id = :projectId");
        if (filter.status() != null) {
            where.append(" AND status = :status");
            params.addValue("status", filter.status());
        }
        if (filter.target() != null) {
            where.append(" AND target ILIKE :target ESCAPE '\\'");
            params.addValue("target", "%" + filter.target().replace("\\", "\\\\").replace("%", "\\%")
                    .replace("_", "\\_") + "%");
        }
        if (filter.source() != null) {
            where.append(" AND source = :source");
            params.addValue("source", filter.source());
        }
        return where.toString();
    }

    private ExecutionLogDto mapLog(ResultSet rs, int row) throws SQLException {
        String preview = rs.getString("arguments_preview");
        JsonNode previewNode = preview == null ? null : json.parse(preview);
        return new ExecutionLogDto(rs.getLong("id"), rs.getObject("project_id", UUID.class),
                rs.getObject("server_id", UUID.class), rs.getString("kind"), rs.getString("target"),
                rs.getString("status"), rs.getInt("duration_ms"), rs.getString("error_code"),
                rs.getString("error_message"), rs.getString("principal"), rs.getString("source"), previewNode,
                rs.getString("trace_id"), instant(rs, "created_at"));
    }

    private static MapSqlParameterSource params(Collection<UUID> projectIds, Instant from) {
        return new MapSqlParameterSource("ids", projectIds).addValue("from", odt(from));
    }

    static Instant alignDown(Instant instant, Duration bucket) {
        long size = bucket.toMillis();
        long offset = instant.toEpochMilli() - BUCKET_ORIGIN.toEpochMilli();
        return BUCKET_ORIGIN.plusMillis(Math.floorDiv(offset, size) * size);
    }

    private static OffsetDateTime odt(Instant instant) {
        return OffsetDateTime.ofInstant(instant, ZoneOffset.UTC);
    }

    private static Instant instant(ResultSet rs, String column) throws SQLException {
        OffsetDateTime value = rs.getObject(column, OffsetDateTime.class);
        return value == null ? null : value.toInstant();
    }

    static double rate(long errors, long executions) {
        return executions == 0 ? 0 : Math.round(errors * 10_000.0 / executions) / 10_000.0;
    }

    static double round(double value) {
        return Math.round(value * 100.0) / 100.0;
    }
}
