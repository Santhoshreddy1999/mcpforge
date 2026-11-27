package dev.mcpforge.server;

import com.fasterxml.jackson.databind.JsonNode;
import dev.mcpforge.common.json.Json;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeParseException;
import java.util.Locale;

/** Copies a runtime {@code RuntimeServer} document onto the stored server row. */
final class RuntimeState {

    private RuntimeState() {
    }

    static void apply(McpServer server, JsonNode state, Instant now) {
        McpServer.Status status = status(Json.text(state, "status"));
        if (status != null) {
            server.setStatus(status);
        }
        McpServer.Health health = health(Json.text(state, "health"));
        if (health != null) {
            server.setHealth(health);
        }
        Instant lastHealth = instant(Json.text(state, "lastHealthAt"));
        if (lastHealth != null) {
            server.setLastHealthAt(lastHealth);
        }
        if (state.hasNonNull("endpointUrl")) {
            server.setEndpointUrl(state.get("endpointUrl").asText());
        }
        if (state.hasNonNull("internalUrl")) {
            server.setInternalUrl(state.get("internalUrl").asText());
        }
        if (state.hasNonNull("containerId")) {
            server.setContainerId(state.get("containerId").asText());
        }
        String isolation = Json.text(state, "isolation");
        if ("container".equals(isolation) || "process".equals(isolation)) {
            server.setIsolation(isolation);
        }
        Instant startedAt = instant(Json.text(state, "startedAt"));
        if (startedAt != null) {
            server.setStartedAt(startedAt);
        }
        Instant stoppedAt = instant(Json.text(state, "stoppedAt"));
        if (stoppedAt != null) {
            server.setStoppedAt(stoppedAt);
        } else if (status == McpServer.Status.STOPPED && server.getStoppedAt() == null) {
            server.setStoppedAt(now);
        }
        String error = Json.text(state, "error");
        if (error != null || status == McpServer.Status.RUNNING) {
            server.setLastError(error);
        }
        if (state.path("resources").isObject()) {
            server.setResourceUsage(state.get("resources"));
        }
    }

    static McpServer.Status status(String value) {
        if (value == null) {
            return null;
        }
        try {
            return McpServer.Status.valueOf(value.toUpperCase(Locale.ROOT));
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    static McpServer.Health health(String value) {
        if (value == null) {
            return null;
        }
        try {
            return McpServer.Health.valueOf(value.toUpperCase(Locale.ROOT));
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    static Instant instant(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        try {
            return Instant.parse(value);
        } catch (DateTimeParseException e) {
            try {
                return OffsetDateTime.parse(value).toInstant();
            } catch (DateTimeParseException notOffset) {
                try {
                    return LocalDateTime.parse(value).toInstant(ZoneOffset.UTC);
                } catch (DateTimeParseException ignored) {
                    return null;
                }
            }
        }
    }
}
