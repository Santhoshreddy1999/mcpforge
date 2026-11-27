package dev.mcpforge.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.mcpforge.support.IntegrationTest;
import dev.mcpforge.support.MockService;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class AiIT extends IntegrationTest {

    @Test
    void specDraftsAreRecordedAndWriteToolsStayPending() throws Exception {
        Session owner = register("owner@example.com");
        ObjectNode drafted = bikeManagerManifest();
        ((ObjectNode) drafted.get("tools").get(2)).putObject("approval").put("status", "approved");
        ObjectNode response = mapper.createObjectNode();
        response.set("manifest", drafted);
        response.put("rationale", "Modelled on the fuel log");
        response.putArray("warnings").add("Check the SQL");
        response.putObject("lint").putArray("errors");
        response.put("provider", "openai");
        response.put("model", "gpt-test");
        response.putArray("steps").add("draft");
        response.putObject("usage").put("inputTokens", 120).put("outputTokens", 900);
        GENERATOR.on("POST", "/v1/ai/spec", r -> MockService.json(200, response.toString()));

        JsonNode result = ok(postAs(owner, "/api/v1/ai/spec",
                Map.of("description", "Track fuel and services for my motorcycles", "language", "python")));

        assertThat(result.path("manifest").path("tools").get(2).path("approval").path("status").asText())
                .isEqualTo("pending");
        assertThat(result.path("rationale").asText()).isEqualTo("Modelled on the fuel log");
        assertThat(result.path("provider").asText()).isEqualTo("openai");
        UUID generationId = UUID.fromString(result.path("generationId").asText());

        JsonNode sent = mapper.readTree(GENERATOR.requests("POST", "/v1/ai/spec").get(0).body());
        assertThat(sent.path("description").asText()).isEqualTo("Track fuel and services for my motorcycles");
        assertThat(sent.path("language").asText()).isEqualTo("python");

        Map<String, Object> row = jdbc.queryForMap("SELECT kind, status, provider, model, input_tokens, "
                + "output_tokens, organization_id FROM ai_generations WHERE id = ?", generationId);
        assertThat(row).containsEntry("kind", "spec").containsEntry("status", "SUCCESS")
                .containsEntry("provider", "openai").containsEntry("model", "gpt-test")
                .containsEntry("input_tokens", 120).containsEntry("output_tokens", 900)
                .containsEntry("organization_id", owner.organizationId());
        assertThat(auditRows("ai.spec")).singleElement()
                .satisfies(audit -> assertThat(audit.get("target_id")).isEqualTo(generationId.toString()));

        getAs(owner, "/api/v1/ai/history").andExpect(status().isOk())
                .andExpect(jsonPath("$.totalItems").value(1))
                .andExpect(jsonPath("$.items[0].kind").value("spec"));
    }

    @Test
    void assistantCallsCarryProjectContextAndAreAudited() throws Exception {
        Session owner = register("owner@example.com");
        Session viewer = member(owner, "viewer@example.com", "VIEWER");
        UUID project = importBikeManager(owner);
        GENERATOR.onJson("POST", "/v1/ai/assist", 200, """
                {"reply": "It lists the bikes.", "provider": "anthropic", "model": "claude-test",
                 "data": {"tool": {"name": "delete_bike", "operation": "destructive",
                                   "approval": {"status": "approved"}}}}
                """);

        JsonNode reply = ok(postAs(viewer, "/api/v1/ai/assist", Map.of("task", "explain",
                "projectId", project.toString(), "toolName", "list_bikes",
                "messages", List.of(Map.of("role", "user", "content", "What does list_bikes do?")))));

        assertThat(reply.path("reply").asText()).isEqualTo("It lists the bikes.");
        assertThat(reply.path("data").path("tool").path("approval").path("status").asText()).isEqualTo("pending");
        JsonNode sent = mapper.readTree(GENERATOR.requests("POST", "/v1/ai/assist").get(0).body());
        assertThat(sent.path("manifest").path("metadata").path("name").asText()).isEqualTo("bike-manager");
        assertThat(sent.path("toolName").asText()).isEqualTo("list_bikes");
        assertThat(auditRows("ai.assist")).singleElement()
                .satisfies(row -> assertThat((String) row.get("metadata")).contains("\"task\": \"explain\""));

        postAs(viewer, "/api/v1/ai/assist", Map.of("task", "hack", "messages",
                List.of(Map.of("role", "user", "content", "x")))).andExpect(status().isUnprocessableEntity());
        postAs(viewer, "/api/v1/ai/spec", Map.of("description", "x", "projectId", project.toString()))
                .andExpect(status().isForbidden());
    }

    @Test
    void providerFailuresAreRecordedAsErrors() throws Exception {
        Session owner = register("owner@example.com");
        GENERATOR.onJson("POST", "/v1/ai/spec", 503, "{\"detail\":\"no provider configured\"}");

        postAs(owner, "/api/v1/ai/spec", Map.of("description", "Anything"))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("generator_unavailable"));

        assertThat(jdbc.queryForObject("SELECT status FROM ai_generations", String.class)).isEqualTo("ERROR");
        assertThat(auditRows("ai.spec")).singleElement()
                .satisfies(row -> assertThat(row.get("outcome")).isEqualTo("FAILURE"));
    }
}
