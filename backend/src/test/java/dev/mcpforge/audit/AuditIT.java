package dev.mcpforge.audit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import dev.mcpforge.support.IntegrationTest;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;

class AuditIT extends IntegrationTest {

    @Test
    void mutationsAreAuditedAndQueryable() throws Exception {
        Session owner = register("owner@example.com");
        UUID project = createProject(owner, "Audited");
        UUID tool = UUID.fromString(ok(postAs(owner, "/api/v1/projects/{id}/tools", Map.of("name", "wipe",
                "description", "Deletes", "operation", "destructive",
                "handler", Map.of("type", "static", "value", "x")), project)).path("id").asText());
        postAs(owner, "/api/v1/projects/{p}/tools/{t}/approve", null, project, tool).andExpect(status().isOk());
        postAs(owner, "/api/v1/projects/{id}/credentials", Map.of("name", "Token", "envVar", "API_TOKEN",
                "value", "tok-0123456789abcdef"), project).andExpect(status().isCreated());

        JsonNode page = ok(getAs(owner, "/api/v1/audit-logs?projectId={id}", project));
        assertThat(page.path("items").findValuesAsText("action")).containsExactly("credential.create",
                "tool.approve", "tool.create", "project.create");
        JsonNode approve = page.path("items").get(1);
        assertThat(approve.path("actor").path("type").asText()).isEqualTo("USER");
        assertThat(approve.path("actor").path("id").asText()).isEqualTo(owner.userId().toString());
        assertThat(approve.path("actor").path("label").asText()).isEqualTo("owner@example.com");
        assertThat(approve.path("targetType").asText()).isEqualTo("tool");
        assertThat(approve.path("targetId").asText()).isEqualTo(tool.toString());
        assertThat(approve.path("projectName").asText()).isEqualTo("Audited");
        assertThat(approve.path("outcome").asText()).isEqualTo("SUCCESS");
        assertThat(page.toString()).doesNotContain("tok-0123456789abcdef");

        JsonNode tools = ok(getAs(owner, "/api/v1/audit-logs?organizationId={org}&action=tool.*",
                owner.organizationId()));
        assertThat(tools.path("items").findValuesAsText("action")).containsExactly("tool.approve", "tool.create");

        JsonNode all = ok(getAs(owner, "/api/v1/audit-logs"));
        assertThat(all.path("items").findValuesAsText("action")).contains("auth.register", "project.create");
    }

    @Test
    void apiKeyActionsAreAttributedToTheKey() throws Exception {
        Session owner = register("owner@example.com");
        UUID project = createProject(owner, "Automation");
        JsonNode key = ok(postAs(owner, "/api/v1/projects/{id}/api-keys", Map.of("name", "ci",
                "scopes", List.of("projects:write")), project));

        mvc.perform(post("/api/v1/projects/{id}/tools", project).header("X-API-Key", key.path("key").asText())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"ping\",\"description\":\"Ping\",\"handler\":{\"type\":\"static\"}}"))
                .andExpect(status().isCreated());

        String keyId = key.path("id").asText();
        assertThat(auditRows("tool.create")).singleElement().satisfies(row -> {
            assertThat(row.get("actor_type")).isEqualTo("API_KEY");
            assertThat(row.get("actor_id")).as("actor_id references users").isNull();
            assertThat((String) row.get("metadata")).contains("\"keyId\": \"" + keyId + "\"");
        });

        JsonNode byKey = ok(getAs(owner, "/api/v1/audit-logs?projectId={p}&actorId={k}", project, keyId));
        assertThat(byKey.path("items")).hasSize(1);
        JsonNode actor = byKey.path("items").get(0).path("actor");
        assertThat(actor.path("type").asText()).isEqualTo("API_KEY");
        assertThat(actor.path("id").asText()).isEqualTo(keyId);
        assertThat(actor.path("label").asText()).contains(key.path("prefix").asText());
    }

    @Test
    void auditLogsAreRestrictedToAdmins() throws Exception {
        Session owner = register("owner@example.com");
        Session developer = member(owner, "dev@example.com", "DEVELOPER");
        Session outsider = register("outsider@example.com");
        UUID project = createProject(owner, "Private");

        JsonNode personal = ok(getAs(developer, "/api/v1/audit-logs"));
        assertThat(personal.path("items").findValuesAsText("action"))
                .as("only the developer's own workspace").containsExactly("auth.register");
        getAs(developer, "/api/v1/audit-logs?organizationId={org}", owner.organizationId())
                .andExpect(status().isForbidden());
        getAs(developer, "/api/v1/audit-logs?projectId={id}", project).andExpect(status().isForbidden());
        getAs(outsider, "/api/v1/audit-logs?projectId={id}", project).andExpect(status().isNotFound());

        JsonNode own = ok(getAs(outsider, "/api/v1/audit-logs"));
        assertThat(own.path("items").findValuesAsText("action")).containsExactly("auth.register");
    }
}
