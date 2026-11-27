package dev.mcpforge.project;

import dev.mcpforge.project.ProjectDtos.LatestVersion;
import java.sql.Timestamp;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Component;

/** Batch statistics for project summaries (one query per table, regardless of page size). */
@Component
public class ProjectStatsQuery {

    public record Stats(long tools, long enabledTools, long pendingApprovals, long resources, long prompts,
                        long integrations, String devServerStatus, LatestVersion latestVersion) {

        static final Stats EMPTY = new Stats(0, 0, 0, 0, 0, 0, null, null);
    }

    private final NamedParameterJdbcTemplate jdbc;

    public ProjectStatsQuery(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public Stats load(UUID projectId) {
        return load(List.of(projectId)).getOrDefault(projectId, Stats.EMPTY);
    }

    public Map<UUID, Stats> load(Collection<UUID> projectIds) {
        Map<UUID, Stats> out = new HashMap<>();
        if (projectIds.isEmpty()) {
            return out;
        }
        MapSqlParameterSource params = new MapSqlParameterSource("ids", List.copyOf(projectIds));
        Map<UUID, long[]> tools = new HashMap<>();
        jdbc.query("""
                SELECT project_id, count(*) AS total, count(*) FILTER (WHERE enabled) AS enabled,
                       count(*) FILTER (WHERE approval_status = 'pending') AS pending
                FROM tools WHERE project_id IN (:ids) GROUP BY project_id
                """, params, rs -> {
            tools.put(rs.getObject("project_id", UUID.class),
                    new long[] {rs.getLong("total"), rs.getLong("enabled"), rs.getLong("pending")});
        });
        Map<UUID, Long> resources = counts("resources", params);
        Map<UUID, Long> prompts = counts("prompts", params);
        Map<UUID, Long> integrations = counts("integrations", params);
        Map<UUID, String> servers = new HashMap<>();
        jdbc.query("SELECT project_id, status FROM mcp_servers WHERE environment = 'development' "
                + "AND project_id IN (:ids)", params, rs -> {
            servers.put(rs.getObject("project_id", UUID.class), rs.getString("status"));
        });
        Map<UUID, LatestVersion> versions = new HashMap<>();
        jdbc.query("""
                SELECT DISTINCT ON (project_id) project_id, id, version_number, semver, status, created_at
                FROM server_versions WHERE project_id IN (:ids)
                ORDER BY project_id, version_number DESC
                """, params, rs -> {
            Timestamp created = rs.getTimestamp("created_at");
            versions.put(rs.getObject("project_id", UUID.class), new LatestVersion(rs.getObject("id", UUID.class),
                    rs.getInt("version_number"), rs.getString("semver"), rs.getString("status"),
                    created == null ? null : created.toInstant()));
        });
        for (UUID id : projectIds) {
            long[] t = tools.getOrDefault(id, new long[3]);
            out.put(id, new Stats(t[0], t[1], t[2], resources.getOrDefault(id, 0L), prompts.getOrDefault(id, 0L),
                    integrations.getOrDefault(id, 0L), servers.get(id), versions.get(id)));
        }
        return out;
    }

    private Map<UUID, Long> counts(String table, MapSqlParameterSource params) {
        Map<UUID, Long> out = new HashMap<>();
        jdbc.query("SELECT project_id, count(*) AS total FROM " + table + " WHERE project_id IN (:ids) "
                + "GROUP BY project_id", params, rs -> {
            out.put(rs.getObject("project_id", UUID.class), rs.getLong("total"));
        });
        return out;
    }
}
