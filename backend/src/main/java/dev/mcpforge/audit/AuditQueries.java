package dev.mcpforge.audit;

import com.fasterxml.jackson.databind.JsonNode;
import dev.mcpforge.common.json.Json;
import dev.mcpforge.common.json.JsonSupport;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.Collection;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

/** Read access to {@code audit_logs}. */
@Repository
public class AuditQueries {

    public record Actor(UUID id, AuditRecord.ActorType type, String label) {
    }

    public record AuditEventDto(long id, UUID organizationId, UUID projectId, String projectName, Actor actor,
                                String action, String targetType, String targetId, AuditRecord.Outcome outcome,
                                JsonNode metadata, String ipAddress, Instant createdAt) {
    }

    /** {@code organizationIds} and {@code projectIds} restrict the scope; null means unrestricted. */
    public record AuditFilter(Collection<UUID> organizationIds, Collection<UUID> projectIds, String action,
                              UUID actorId) {
    }

    /** Metadata key holding the API key id of {@code API_KEY} actors. */
    public static final String KEY_ID = "keyId";

    private static final String SELECT = """
            SELECT a.id, a.organization_id, a.project_id, p.name AS project_name,
                   COALESCE(a.actor_id, CASE WHEN a.actor_type = 'API_KEY'
                        AND a.metadata ->> 'keyId' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                        THEN (a.metadata ->> 'keyId')::uuid END) AS actor_id,
                   a.actor_type, a.actor_label, a.action, a.target_type, a.target_id, a.outcome, a.metadata,
                   a.ip_address, a.created_at
            FROM audit_logs a LEFT JOIN projects p ON p.id = a.project_id
            """;

    private final NamedParameterJdbcTemplate jdbc;
    private final JsonSupport json;

    public AuditQueries(NamedParameterJdbcTemplate jdbc, JsonSupport json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    public long count(AuditFilter filter) {
        MapSqlParameterSource params = new MapSqlParameterSource();
        String where = where(filter, params);
        Long total = jdbc.queryForObject("SELECT count(*) FROM audit_logs a " + where, params, Long.class);
        return total == null ? 0 : total;
    }

    public List<AuditEventDto> page(AuditFilter filter, long offset, int limit) {
        MapSqlParameterSource params = new MapSqlParameterSource();
        String sql = SELECT + where(filter, params) + " ORDER BY a.created_at DESC, a.id DESC LIMIT :limit OFFSET :offset";
        params.addValue("limit", limit).addValue("offset", offset);
        return jdbc.query(sql, params, this::map);
    }

    private static String where(AuditFilter filter, MapSqlParameterSource params) {
        StringBuilder where = new StringBuilder("WHERE true");
        if (filter.organizationIds() != null) {
            if (filter.organizationIds().isEmpty()) {
                return "WHERE false";
            }
            where.append(" AND a.organization_id IN (:orgIds)");
            params.addValue("orgIds", filter.organizationIds());
        }
        if (filter.projectIds() != null) {
            if (filter.projectIds().isEmpty()) {
                return "WHERE false";
            }
            where.append(" AND a.project_id IN (:projectIds)");
            params.addValue("projectIds", filter.projectIds());
        }
        if (filter.action() != null) {
            if (filter.action().endsWith(".*")) {
                where.append(" AND a.action LIKE :action ESCAPE '\\'");
                String prefix = filter.action().substring(0, filter.action().length() - 1);
                params.addValue("action", prefix.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%");
            } else {
                where.append(" AND a.action = :action");
                params.addValue("action", filter.action());
            }
        }
        if (filter.actorId() != null) {
            where.append(" AND (a.actor_id = :actorId OR (a.actor_type = 'API_KEY' AND a.metadata ->> 'keyId' = "
                    + ":actorKey))");
            params.addValue("actorId", filter.actorId());
            params.addValue("actorKey", filter.actorId().toString());
        }
        return where.toString();
    }

    private AuditEventDto map(ResultSet rs, int row) throws SQLException {
        String metadata = rs.getString("metadata");
        OffsetDateTime created = rs.getObject("created_at", OffsetDateTime.class);
        return new AuditEventDto(rs.getLong("id"), rs.getObject("organization_id", UUID.class),
                rs.getObject("project_id", UUID.class), rs.getString("project_name"),
                new Actor(rs.getObject("actor_id", UUID.class),
                        AuditRecord.ActorType.valueOf(rs.getString("actor_type")), rs.getString("actor_label")),
                rs.getString("action"), rs.getString("target_type"), rs.getString("target_id"),
                AuditRecord.Outcome.valueOf(rs.getString("outcome")),
                metadata == null ? Json.object() : json.parse(metadata), rs.getString("ip_address"),
                created == null ? null : created.toInstant());
    }
}
