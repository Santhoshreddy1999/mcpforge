package dev.mcpforge.audit;

import com.fasterxml.jackson.databind.JsonNode;
import dev.mcpforge.common.json.JsonSupport;
import dev.mcpforge.common.redaction.Redactor;
import dev.mcpforge.common.security.AuthPrincipal;
import dev.mcpforge.common.security.ClientInfo;
import dev.mcpforge.common.security.CurrentPrincipal;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import java.sql.Types;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * Appends audit events. {@link #record} joins the caller's transaction so that an action and its
 * audit row commit or roll back together; {@link #recordIndependently} commits on its own and is
 * used for failures (e.g. rejected logins) whose surrounding transaction is rolled back.
 */
@Service
public class AuditService {

    private static final String INSERT = """
            INSERT INTO audit_logs (organization_id, project_id, actor_id, actor_type, actor_label, action,
                                    target_type, target_id, outcome, metadata, ip_address, user_agent)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CAST(? AS jsonb), ?, ?)
            """;

    private final JdbcTemplate jdbc;
    private final JsonSupport json;
    private final Redactor redactor;

    @PersistenceContext
    private EntityManager entityManager;

    public AuditService(JdbcTemplate jdbc, JsonSupport json, Redactor redactor) {
        this.jdbc = jdbc;
        this.json = json;
        this.redactor = redactor;
    }

    @Transactional(propagation = Propagation.REQUIRED)
    public void record(AuditRecord record) {
        if (TransactionSynchronizationManager.isActualTransactionActive()) {
            // Pending JPA inserts (e.g. a new project) must exist before the FK-bearing audit row.
            entityManager.flush();
        }
        insert(record);
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void recordIndependently(AuditRecord record) {
        insert(record);
    }

    private void insert(AuditRecord record) {
        if (record.actorType == null) {
            AuthPrincipal principal = CurrentPrincipal.optional().orElse(null);
            if (principal == null) {
                record.actor(AuditRecord.ActorType.SYSTEM, null, null);
            } else if (principal.isUser()) {
                record.actor(AuditRecord.ActorType.USER, principal.userId(), principal.label());
            } else {
                // actor_id references users, so the key id travels in the metadata.
                record.actor(AuditRecord.ActorType.API_KEY, null, principal.label());
                record.meta(AuditQueries.KEY_ID, principal.apiKeyId());
            }
        }
        ClientInfo client = ClientInfo.current();
        JsonNode metadata = redactor.redact(json.toTree(record.metadata));
        jdbc.update(INSERT, ps -> {
            ps.setObject(1, record.organizationId, Types.OTHER);
            ps.setObject(2, record.projectId, Types.OTHER);
            ps.setObject(3, record.actorId, Types.OTHER);
            ps.setString(4, record.actorType.name());
            ps.setString(5, truncate(record.actorLabel, 320));
            ps.setString(6, record.action);
            ps.setString(7, truncate(record.targetType, 50));
            ps.setString(8, truncate(record.targetId, 100));
            ps.setString(9, record.outcome.name());
            ps.setString(10, json.toJson(metadata));
            ps.setString(11, truncate(client.ipAddress(), 64));
            ps.setString(12, truncate(client.userAgent(), 300));
        });
    }

    private static String truncate(String value, int max) {
        return value == null || value.length() <= max ? value : value.substring(0, max);
    }
}
