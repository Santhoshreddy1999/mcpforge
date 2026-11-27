package dev.mcpforge.monitoring;

import com.fasterxml.jackson.databind.JsonNode;
import java.time.Instant;
import java.util.UUID;

/** One tool/resource/prompt execution to append to {@code execution_logs}. */
public record ExecutionEvent(UUID projectId, UUID serverId, String kind, String target, String status,
                             int durationMs, String errorCode, String errorMessage, String principal, String source,
                             JsonNode argumentsPreview, String traceId, Instant createdAt) {

    public static final String SOURCE_PLAYGROUND = "playground";
    public static final String SOURCE_RUNTIME = "runtime";
    public static final String SOURCE_TELEMETRY = "telemetry";
    public static final String SOURCE_TEST = "test";
}
