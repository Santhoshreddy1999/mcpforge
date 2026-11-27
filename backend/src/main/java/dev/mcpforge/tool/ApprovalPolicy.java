package dev.mcpforge.tool;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.NullNode;
import java.util.List;
import java.util.Objects;

/**
 * Approval rules for tools: read tools need no approval; write and destructive tools start
 * {@code pending}; an approved (or rejected) tool returns to {@code pending} when its
 * {@code operation}, {@code input}, {@code handler} or {@code access} change.
 */
public final class ApprovalPolicy {

    static final List<String> REVIEWED_FIELDS = List.of("input", "handler", "access");

    private ApprovalPolicy() {
    }

    public static boolean requiresApproval(String operation) {
        return !"read".equals(operation == null ? "read" : operation);
    }

    public static ApprovalStatus initialStatus(String operation) {
        return requiresApproval(operation) ? ApprovalStatus.PENDING : ApprovalStatus.NOT_REQUIRED;
    }

    public static String operation(JsonNode spec) {
        return spec == null ? "read" : spec.path("operation").asText("read");
    }

    /** True when a change between the two specs invalidates a previous review. */
    public static boolean reviewRelevantChange(JsonNode previous, JsonNode next) {
        if (!operation(previous).equals(operation(next))) {
            return true;
        }
        for (String field : REVIEWED_FIELDS) {
            if (!Objects.equals(normalized(previous, field), normalized(next, field))) {
                return true;
            }
        }
        return false;
    }

    /**
     * The approval status after replacing {@code previous} (with status {@code current}) by
     * {@code next}. {@code null} previous means a new tool.
     */
    public static ApprovalStatus next(ApprovalStatus current, JsonNode previous, JsonNode next) {
        String operation = operation(next);
        if (!requiresApproval(operation)) {
            return ApprovalStatus.NOT_REQUIRED;
        }
        if (previous == null || current == null || current == ApprovalStatus.NOT_REQUIRED) {
            return ApprovalStatus.PENDING;
        }
        if ((current == ApprovalStatus.APPROVED || current == ApprovalStatus.REJECTED)
                && reviewRelevantChange(previous, next)) {
            return ApprovalStatus.PENDING;
        }
        return current;
    }

    private static JsonNode normalized(JsonNode spec, String field) {
        JsonNode value = spec == null ? null : spec.get(field);
        if (value == null || value.isNull()) {
            return NullNode.getInstance();
        }
        if ("access".equals(field) && value.isObject()) {
            boolean required = value.path("required").asBoolean(true);
            JsonNode scopes = value.path("scopes");
            boolean noScopes = scopes.isMissingNode() || (scopes.isArray() && scopes.isEmpty());
            if (required && noScopes && value.size() <= 2) {
                return NullNode.getInstance();
            }
        }
        return value;
    }
}
