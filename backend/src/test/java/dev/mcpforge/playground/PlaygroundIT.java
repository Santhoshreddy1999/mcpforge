package dev.mcpforge.playground;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import dev.mcpforge.support.IntegrationTest;
import dev.mcpforge.support.MockService;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class PlaygroundIT extends IntegrationTest {

    private Session owner;
    private UUID project;
    private String serverId;

    @BeforeEach
    void runningServer() throws Exception {
        owner = register("owner@example.com");
        project = importBikeManager(owner);
        mockGenerate();
        generateVersion(owner, project);
        RUNTIME.on("POST", "/v1/servers/[^/]+/start", request -> MockService.json(200, Map.of(
                "serverId", request.path().split("/")[3], "status", "RUNNING", "health", "HEALTHY",
                "endpointUrl", "http://127.0.0.1:18002/mcp", "driver", "docker", "isolation", "container")));
        serverId = ok(postAs(owner, "/api/v1/projects/{id}/servers/start", null, project)).path("id").asText();

        RUNTIME.onJson("POST", "/v1/inspector/sessions", 201, """
                {"sessionId": "sess-1", "target": {"kind": "managed", "url": "http://mcp:8000/mcp",
                 "transport": "streamable-http"}, "serverInfo": {"name": "bike-manager", "version": "0.1.0"},
                 "protocolVersion": "2025-06-18", "capabilities": {"tools": {}}}
                """);
        RUNTIME.onJson("POST", "/v1/inspector/sessions/sess-1/call-tool", 200, """
                {"ok": true, "durationMs": 17, "isError": false,
                 "content": [{"type": "text", "text": "[{\\"id\\": 1, \\"name\\": \\"Daily\\"}]"}]}
                """);
        RUNTIME.on("DELETE", "/v1/inspector/sessions/sess-1", r -> new okhttp3.mockwebserver.MockResponse()
                .setResponseCode(204));
    }

    @Test
    void managedSessionsCallToolsAndRecordExecutions() throws Exception {
        postAs(owner, "/api/v1/playground/sessions", Map.of("projectId", project.toString()))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.sessionId").value("sess-1"));

        JsonNode target = mapper.readTree(RUNTIME.requests("POST", "/v1/inspector/sessions").get(0).body());
        assertThat(target.toString()).contains(serverId);
        assertThat(target.findValue("Authorization").asText()).startsWith("Bearer mcpsbx_");

        postAs(owner, "/api/v1/playground/sessions/sess-1/tools/call", Map.of("name", "list_bikes",
                "arguments", Map.of("limit", 5, "api_token", "tok-very-secret")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ok").value(true))
                .andExpect(jsonPath("$.content[0].type").value("text"));

        JsonNode call = mapper.readTree(RUNTIME.requests("POST", "/v1/inspector/sessions/sess-1/call-tool").get(0)
                .body());
        assertThat(call.path("name").asText()).isEqualTo("list_bikes");
        assertThat(call.path("arguments").path("api_token").asText()).as("the server gets the real arguments")
                .isEqualTo("tok-very-secret");

        JsonNode executions = ok(getAs(owner, "/api/v1/projects/{id}/executions?source=playground", project));
        assertThat(executions.path("totalItems").asInt()).isEqualTo(1);
        JsonNode execution = executions.path("items").get(0);
        assertThat(execution.path("status").asText()).isEqualTo("SUCCESS");
        assertThat(execution.path("durationMs").asInt()).isEqualTo(17);
        assertThat(execution.path("argumentsPreview").path("limit").asInt()).isEqualTo(5);
        assertThat(execution.path("argumentsPreview").path("api_token").asText()).isEqualTo("[REDACTED]");
        assertThat(auditRows("playground.session")).hasSize(1);
        assertThat(auditRows("playground.call")).hasSize(1);

        Session stranger = register("stranger@example.com");
        postAs(stranger, "/api/v1/playground/sessions/sess-1/tools/call", Map.of("name", "list_bikes"))
                .andExpect(status().isNotFound());

        deleteAs(owner, "/api/v1/playground/sessions/sess-1").andExpect(status().isNoContent());
        assertThat(RUNTIME.requests("DELETE", "/v1/inspector/sessions/sess-1")).hasSize(1);
        postAs(owner, "/api/v1/playground/sessions/sess-1/ping", null).andExpect(status().isNotFound());
    }

    @Test
    void remoteTargetsPassTheSsrfGuard() throws Exception {
        postAs(owner, "/api/v1/playground/sessions", Map.of("url", "http://169.254.169.254/latest/meta-data"))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("url_not_allowed"));
        postAs(owner, "/api/v1/playground/sessions", Map.of("url", "http://127.0.0.1:8000/mcp",
                "projectId", project.toString()))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("url_not_allowed"));
        assertThat(RUNTIME.requests("POST", "/v1/inspector/sessions")).isEmpty();
    }

    @Test
    void stoppedServersCannotBeInspected() throws Exception {
        RUNTIME.onJson("POST", "/v1/servers/[^/]+/stop", 404, "{\"detail\":\"gone\"}");
        postAs(owner, "/api/v1/projects/{p}/servers/{s}/stop", null, project, serverId).andExpect(status().isOk());

        postAs(owner, "/api/v1/playground/sessions", Map.of("projectId", project.toString()))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("server_not_running"));
    }
}
