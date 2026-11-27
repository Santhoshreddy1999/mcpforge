package dev.mcpforge.ingest;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import dev.mcpforge.support.IntegrationTest;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.ResultActions;

class IngestIT extends IntegrationTest {

    private String apiKey(Session owner, UUID project, String... scopes) throws Exception {
        return ok(postAs(owner, "/api/v1/projects/{id}/api-keys", Map.of("name", "telemetry",
                "scopes", List.of(scopes)), project)).path("key").asText();
    }

    private ResultActions ingest(String key, Object body) throws Exception {
        return mvc.perform(post("/api/v1/ingest/executions").header("X-API-Key", key)
                .contentType(MediaType.APPLICATION_JSON).content(mapper.writeValueAsString(body)));
    }

    @Test
    void telemetryIsRecordedRedactedAndAggregated() throws Exception {
        Session owner = register("owner@example.com");
        UUID project = importBikeManager(owner);
        String key = apiKey(owner, project, "ingest");

        ingest(key, Map.of("events", List.of(
                Map.of("target", "list_bikes", "status", "SUCCESS", "durationMs", 12.4),
                Map.of("target", "list_bikes", "status", "success", "durationMs", 30),
                Map.of("kind", "tool", "target", "add_fuel_entry", "status", "ERROR", "durationMs", 41,
                        "errorCode", "DB_ERROR", "errorMessage", "connect failed: password=hunter2",
                        "principal", "key:abcd", "traceId", "trace-1"),
                Map.of("kind", "resource", "target", "bike://{bike_id}/summary", "status", "DENIED",
                        "durationMs", 1))))
                .andExpect(status().isAccepted())
                .andExpect(jsonPath("$.accepted").value(4));

        JsonNode page = ok(getAs(owner, "/api/v1/projects/{id}/executions", project));
        assertThat(page.path("totalItems").asInt()).isEqualTo(4);
        JsonNode error = ok(getAs(owner, "/api/v1/projects/{id}/executions?status=ERROR", project))
                .path("items").get(0);
        assertThat(error.path("target").asText()).isEqualTo("add_fuel_entry");
        assertThat(error.path("errorMessage").asText()).isEqualTo("connect failed: password=[REDACTED]");
        assertThat(error.path("source").asText()).isEqualTo("telemetry");
        assertThat(error.path("traceId").asText()).isEqualTo("trace-1");

        JsonNode monitoring = ok(getAs(owner, "/api/v1/projects/{id}/monitoring?range=24h", project));
        assertThat(monitoring.path("totals").path("executions").asLong()).isEqualTo(4);
        assertThat(monitoring.path("totals").path("errors").asLong()).isEqualTo(2);
        assertThat(monitoring.path("totals").path("authFailures").asLong()).isEqualTo(1);
        assertThat(monitoring.path("totals").path("p95DurationMs").asDouble()).isGreaterThan(0);
        JsonNode listBikes = null;
        for (JsonNode tool : monitoring.path("tools")) {
            if ("list_bikes".equals(tool.path("target").asText())) {
                listBikes = tool;
            }
        }
        assertThat(listBikes).isNotNull();
        assertThat(listBikes.path("executions").asLong()).isEqualTo(2);
        assertThat(listBikes.path("avgDurationMs").asDouble()).isEqualTo(21.0);

        String prometheus = mvc.perform(get("/actuator/prometheus")).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);
        assertThat(prometheus).contains("mcpforge_executions_total{").contains("project=\"" + project + "\"")
                .contains("mcpforge_execution_duration_seconds");

        assertThat(jdbc.queryForObject("SELECT count(*) FROM audit_logs WHERE action LIKE 'ingest%'",
                Integer.class)).isZero();
    }

    @Test
    void onlyProjectBoundIngestKeysMayWrite() throws Exception {
        Session owner = register("owner@example.com");
        UUID project = importBikeManager(owner);
        UUID other = createProject(owner, "Other");
        Map<String, Object> body = Map.of("events", List.of(Map.of("target", "t", "status", "SUCCESS",
                "durationMs", 1)));

        ingest(apiKey(owner, project, "projects:read"), body).andExpect(status().isForbidden());
        postAs(owner, "/api/v1/ingest/executions", body).andExpect(status().isForbidden());
        String orgKey = ok(postAs(owner, "/api/v1/organizations/{org}/api-keys", Map.of("name", "org",
                "scopes", List.of("ingest")), owner.organizationId())).path("key").asText();
        ingest(orgKey, body).andExpect(status().isForbidden());

        String key = apiKey(owner, project, "ingest");
        ingest(key, Map.of("serverId", UUID.randomUUID().toString(), "events", body.get("events")))
                .andExpect(status().isUnprocessableEntity());
        ingest(key, Map.of("events", List.of(Map.of("target", "t", "status", "MAYBE", "durationMs", 1))))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.errors[0].field").value("events[0].status"));

        List<Map<String, Object>> tooMany = new ArrayList<>();
        for (int i = 0; i < 501; i++) {
            tooMany.add(Map.of("target", "t", "status", "SUCCESS", "durationMs", 1));
        }
        ingest(key, Map.of("events", tooMany)).andExpect(status().isUnprocessableEntity());

        ingest(key, body).andExpect(status().isAccepted());
        assertThat(ok(getAs(owner, "/api/v1/projects/{id}/executions", other)).path("totalItems").asInt())
                .as("events land only in the key's project").isZero();
        mvc.perform(get("/api/v1/projects/{id}", project).header("X-API-Key", key))
                .andExpect(status().isNotFound());
    }
}
