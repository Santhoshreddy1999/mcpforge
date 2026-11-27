package dev.mcpforge.client;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.mcpforge.config.McpforgeProperties;
import java.util.Map;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

/** Typed client of the runtime service (see docs/api/runtime-api.md). */
@Component
public class RuntimeClient extends InternalHttpSupport {

    public RuntimeClient(McpforgeProperties properties, RestClient.Builder builder, ObjectMapper mapper) {
        super(InternalService.RUNTIME, properties.runtime(), builder, mapper);
    }

    public JsonNode health() {
        return call("GET /healthz", () -> rest.get().uri("/healthz").retrieve().body(JsonNode.class));
    }

    public JsonNode listServers() {
        return call("GET /v1/servers", () -> rest.get().uri("/v1/servers").retrieve().body(JsonNode.class));
    }

    /** Starts (or replaces) a server; the request carries secrets and is never logged. */
    public JsonNode start(String serverId, ObjectNode startRequest) {
        return post("POST /v1/servers/{id}/start", "/v1/servers/{id}/start", startRequest, serverId);
    }

    public JsonNode get(String serverId) {
        return call("GET /v1/servers/{id}", () -> rest.get().uri("/v1/servers/{id}", serverId).retrieve()
                .body(JsonNode.class));
    }

    public JsonNode stop(String serverId) {
        return post("POST /v1/servers/{id}/stop", "/v1/servers/{id}/stop", null, serverId);
    }

    public JsonNode restart(String serverId) {
        return post("POST /v1/servers/{id}/restart", "/v1/servers/{id}/restart", null, serverId);
    }

    public void delete(String serverId) {
        call("DELETE /v1/servers/{id}", () -> rest.delete().uri("/v1/servers/{id}", serverId).retrieve()
                .toBodilessEntity());
    }

    public JsonNode logs(String serverId, int tail) {
        return call("GET /v1/servers/{id}/logs", () -> rest.get()
                .uri(u -> u.path("/v1/servers/{id}/logs").queryParam("tail", tail).build(serverId))
                .retrieve().body(JsonNode.class));
    }

    public JsonNode createSession(ObjectNode target, boolean allowPrivateNetworks) {
        return post("POST /v1/inspector/sessions", "/v1/inspector/sessions",
                Map.of("target", target, "allowPrivateNetworks", allowPrivateNetworks));
    }

    public JsonNode catalog(String sessionId) {
        return call("GET /v1/inspector/sessions/{sid}/catalog", () -> rest.get()
                .uri("/v1/inspector/sessions/{sid}/catalog", sessionId).retrieve().body(JsonNode.class));
    }

    public JsonNode callTool(String sessionId, String name, JsonNode arguments, Integer timeoutSeconds) {
        ObjectNode body = mapper.createObjectNode();
        body.put("name", name);
        body.set("arguments", arguments == null ? mapper.createObjectNode() : arguments);
        if (timeoutSeconds != null) {
            body.put("timeoutSeconds", timeoutSeconds);
        }
        return post("POST /v1/inspector/sessions/{sid}/call-tool", "/v1/inspector/sessions/{sid}/call-tool", body,
                sessionId);
    }

    public JsonNode readResource(String sessionId, String uri) {
        return post("POST /v1/inspector/sessions/{sid}/read-resource", "/v1/inspector/sessions/{sid}/read-resource",
                Map.of("uri", uri), sessionId);
    }

    public JsonNode getPrompt(String sessionId, String name, JsonNode arguments) {
        ObjectNode body = mapper.createObjectNode();
        body.put("name", name);
        body.set("arguments", arguments == null ? mapper.createObjectNode() : arguments);
        return post("POST /v1/inspector/sessions/{sid}/get-prompt", "/v1/inspector/sessions/{sid}/get-prompt", body,
                sessionId);
    }

    public JsonNode ping(String sessionId) {
        return post("POST /v1/inspector/sessions/{sid}/ping", "/v1/inspector/sessions/{sid}/ping", null, sessionId);
    }

    public JsonNode trace(String sessionId, Integer after) {
        return call("GET /v1/inspector/sessions/{sid}/trace", () -> rest.get()
                .uri(u -> {
                    u.path("/v1/inspector/sessions/{sid}/trace");
                    if (after != null) {
                        u.queryParam("after", after);
                    }
                    return u.build(sessionId);
                })
                .retrieve().body(JsonNode.class));
    }

    public void deleteSession(String sessionId) {
        call("DELETE /v1/inspector/sessions/{sid}", () -> rest.delete()
                .uri("/v1/inspector/sessions/{sid}", sessionId).retrieve().toBodilessEntity());
    }

    private JsonNode post(String operation, String path, Object body, Object... uriVariables) {
        return call(operation, () -> {
            RestClient.RequestBodySpec spec = rest.post().uri(path, uriVariables)
                    .contentType(MediaType.APPLICATION_JSON)
                    .accept(MediaType.APPLICATION_JSON);
            return (body == null ? spec.body(Map.of()) : spec.body(body)).retrieve().body(JsonNode.class);
        });
    }
}
