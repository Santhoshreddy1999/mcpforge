package dev.mcpforge.audit;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

/** Builder for one audit event. Actor and client information default to the current request. */
public final class AuditRecord {

    public enum Outcome { SUCCESS, FAILURE, DENIED }

    public enum ActorType { USER, API_KEY, SYSTEM }

    final String action;
    UUID organizationId;
    UUID projectId;
    String targetType;
    String targetId;
    Outcome outcome = Outcome.SUCCESS;
    final Map<String, Object> metadata = new LinkedHashMap<>();
    ActorType actorType;
    UUID actorId;
    String actorLabel;

    private AuditRecord(String action) {
        this.action = action;
    }

    public static AuditRecord of(String action) {
        return new AuditRecord(action);
    }

    public AuditRecord organization(UUID id) {
        this.organizationId = id;
        return this;
    }

    public AuditRecord project(UUID organizationId, UUID projectId) {
        this.organizationId = organizationId;
        this.projectId = projectId;
        return this;
    }

    public AuditRecord target(String type, Object id) {
        this.targetType = type;
        this.targetId = id == null ? null : id.toString();
        return this;
    }

    public AuditRecord meta(String key, Object value) {
        if (value != null) {
            metadata.put(key, value);
        }
        return this;
    }

    public AuditRecord outcome(Outcome value) {
        this.outcome = value;
        return this;
    }

    public AuditRecord actor(ActorType type, UUID id, String label) {
        this.actorType = type;
        this.actorId = id;
        this.actorLabel = label;
        return this;
    }

    public AuditRecord system(String label) {
        return actor(ActorType.SYSTEM, null, label);
    }
}
