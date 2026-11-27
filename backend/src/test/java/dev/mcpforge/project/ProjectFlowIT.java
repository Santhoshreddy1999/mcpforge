package dev.mcpforge.project;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fasterxml.jackson.dataformat.yaml.YAMLMapper;
import dev.mcpforge.support.IntegrationTest;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class ProjectFlowIT extends IntegrationTest {

    private static Map<String, Object> staticTool(String name, String operation, String value) {
        return Map.of("name", name, "description", "Returns " + value, "operation", operation,
                "handler", Map.of("type", "static", "value", value));
    }

    @Test
    void projectCrud() throws Exception {
        Session owner = register("owner@example.com");

        JsonNode created = json(postAs(owner, "/api/v1/projects", Map.of("name", "Fleet Tracker",
                "organizationId", owner.organizationId().toString(), "language", "typescript"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.slug").value("fleet-tracker"))
                .andExpect(jsonPath("$.language").value("typescript"))
                .andExpect(jsonPath("$.myRole").value("ADMIN")));
        UUID id = UUID.fromString(created.path("id").asText());

        getAs(owner, "/api/v1/projects").andExpect(status().isOk())
                .andExpect(jsonPath("$.totalItems").value(1))
                .andExpect(jsonPath("$.items[0].id").value(id.toString()));
        patchAs(owner, "/api/v1/projects/{id}", Map.of("name", "Fleet Tracker 2", "description", "Trucks"), id)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.name").value("Fleet Tracker 2"))
                .andExpect(jsonPath("$.description").value("Trucks"));
        deleteAs(owner, "/api/v1/projects/{id}", id).andExpect(status().isNoContent());
        getAs(owner, "/api/v1/projects/{id}", id).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("not_found"));

        assertThat(auditRows("project.create")).singleElement().satisfies(row -> {
            assertThat(row.get("target_id")).isEqualTo(id.toString());
            assertThat(row.get("project_id")).as("audit rows outlive the project").isNull();
            assertThat(row.get("organization_id")).isEqualTo(owner.organizationId());
        });
        assertThat(auditRows("project.update")).hasSize(1);
        assertThat(auditRows("project.delete")).hasSize(1);
    }

    @Test
    void toolCrudAndApprovalFlow() throws Exception {
        Session owner = register("owner@example.com");
        Session developer = member(owner, "dev@example.com", "DEVELOPER");
        UUID project = createProject(owner, "Tools");

        JsonNode readTool = json(postAs(developer, "/api/v1/projects/{id}/tools",
                staticTool("get_status", "read", "ok"), project).andExpect(status().isCreated()));
        assertThat(readTool.path("approval").path("status").asText()).isEqualTo("not_required");

        ObjectNode writeSpec = mapper.valueToTree(staticTool("reset_counter", "write", "done"));
        writeSpec.putObject("approval").put("status", "approved");
        JsonNode writeTool = json(postAs(developer, "/api/v1/projects/{id}/tools", writeSpec, project)
                .andExpect(status().isCreated()));
        UUID toolId = UUID.fromString(writeTool.path("id").asText());
        assertThat(writeTool.path("approval").path("status").asText()).as("body approval is ignored")
                .isEqualTo("pending");
        assertThat(writeTool.path("spec").path("approval").path("status").asText()).isEqualTo("pending");

        postAs(developer, "/api/v1/projects/{p}/tools/{t}/approve", null, project, toolId)
                .andExpect(status().isForbidden());

        JsonNode approved = ok(postAs(owner, "/api/v1/projects/{p}/tools/{t}/approve",
                Map.of("note", "Looks safe"), project, toolId));
        assertThat(approved.path("approval").path("status").asText()).isEqualTo("approved");
        assertThat(approved.path("approval").path("approvedBy").path("email").asText()).isEqualTo(owner.email());
        assertThat(approved.path("approval").path("note").asText()).isEqualTo("Looks safe");

        ObjectNode cosmetic = writeSpec.deepCopy().put("description", "Resets the counter to zero");
        cosmetic.remove("approval");
        JsonNode stillApproved = ok(putAs(developer, "/api/v1/projects/{p}/tools/{t}", cosmetic, project, toolId));
        assertThat(stillApproved.path("approval").path("status").asText()).isEqualTo("approved");

        ObjectNode relevant = cosmetic.deepCopy();
        ((ObjectNode) relevant.get("handler")).put("value", "reset everything");
        JsonNode reset = ok(putAs(developer, "/api/v1/projects/{p}/tools/{t}", relevant, project, toolId));
        assertThat(reset.path("approval").path("status").asText()).isEqualTo("pending");
        assertThat(reset.path("approval").path("approvedBy").isNull()).isTrue();

        JsonNode rejected = ok(postAs(owner, "/api/v1/projects/{p}/tools/{t}/reject", Map.of("note", "No"),
                project, toolId));
        assertThat(rejected.path("approval").path("status").asText()).isEqualTo("rejected");

        JsonNode revisions = ok(getAs(owner, "/api/v1/projects/{p}/tools/{t}/revisions", project, toolId));
        assertThat(revisions.size()).isEqualTo(3);

        JsonNode detail = ok(getAs(owner, "/api/v1/projects/{id}", project));
        assertThat(detail.path("toolCount").asInt()).isEqualTo(2);

        deleteAs(developer, "/api/v1/projects/{p}/tools/{t}", project, toolId).andExpect(status().isNoContent());
        getAs(owner, "/api/v1/projects/{p}/tools/{t}", project, toolId).andExpect(status().isNotFound());

        assertThat(auditRows("tool.create")).hasSize(2);
        assertThat(auditRows("tool.update")).hasSize(2);
        assertThat(auditRows("tool.approve")).singleElement()
                .satisfies(row -> assertThat(row.get("target_id")).isEqualTo(toolId.toString()));
        assertThat(auditRows("tool.reject")).hasSize(1);
        assertThat(auditRows("tool.delete")).hasSize(1);
    }

    @Test
    void invalidToolsAreRejected() throws Exception {
        Session owner = register("owner@example.com");
        UUID project = createProject(owner, "Validation");

        postAs(owner, "/api/v1/projects/{id}/tools", Map.of("name", "Bad Name", "description", "x",
                "handler", Map.of("type", "static")), project)
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("validation_failed"));
        postAs(owner, "/api/v1/projects/{id}/tools", staticTool("dup", "read", "1"), project)
                .andExpect(status().isCreated());
        postAs(owner, "/api/v1/projects/{id}/tools", staticTool("dup", "read", "2"), project)
                .andExpect(status().isConflict());
    }

    @Test
    void manifestRoundTripsThroughTheTables() throws Exception {
        Session owner = register("owner@example.com");
        UUID project = importBikeManager(owner);

        JsonNode response = ok(getAs(owner, "/api/v1/projects/{id}/manifest", project));
        ObjectNode manifest = (ObjectNode) response.path("manifest");
        int version = response.path("version").asInt();

        ObjectNode expected = bikeManagerManifest();
        ObjectNode addFuel = (ObjectNode) expected.get("tools").get(2);
        addFuel.putObject("approval").put("status", "pending");
        assertThat(manifest).as("imports reset approvals, everything else is preserved").isEqualTo(expected);
        assertThat(fieldNames(manifest)).containsExactlyElementsOf(fieldNames(expected));
        assertThat(fieldNames(manifest.get("tools").get(1))).containsExactlyElementsOf(
                fieldNames(expected.get("tools").get(1)));

        ObjectNode changed = manifest.deepCopy();
        ((ObjectNode) changed.get("tools").get(0)).put("description", "Lists every bike in the garage");
        ((ArrayNode) changed.get("tools")).add(mapper.valueToTree(staticTool("ping", "read", "pong")));
        ((ObjectNode) changed.get("metadata")).put("version", "0.2.0");

        putAs(owner, "/api/v1/projects/{id}/manifest", Map.of("manifest", changed, "expectedVersion", version),
                project).andExpect(status().isOk()).andExpect(jsonPath("$.toolCount").value(7));

        JsonNode after = ok(getAs(owner, "/api/v1/projects/{id}/manifest", project));
        assertThat(after.path("manifest")).isEqualTo(changed);
        assertThat(after.path("version").asInt()).isGreaterThan(version);

        putAs(owner, "/api/v1/projects/{id}/manifest", Map.of("manifest", changed, "expectedVersion", version),
                project).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("stale_version"));

        ObjectNode invalid = changed.deepCopy();
        ((ObjectNode) invalid.get("tools").get(0)).remove("handler");
        putAs(owner, "/api/v1/projects/{id}/manifest", Map.of("manifest", invalid), project)
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("validation_failed"));

        assertThat(auditRows("project.import")).hasSize(1);
        assertThat(auditRows("manifest.replace")).hasSize(1);
    }

    @Test
    void exportReturnsYamlAttachment() throws Exception {
        Session owner = register("owner@example.com");
        UUID project = importBikeManager(owner);

        var result = mvc.perform(get("/api/v1/projects/{id}/export", project).param("format", "yaml")
                        .header("Authorization", owner.bearer()))
                .andExpect(status().isOk())
                .andExpect(header().string("Content-Disposition",
                        org.hamcrest.Matchers.containsString("bike-manager.mcpforge.yaml")))
                .andReturn();
        JsonNode yaml = new YAMLMapper().readTree(result.getResponse().getContentAsString(StandardCharsets.UTF_8));
        assertThat(yaml.path("metadata").path("name").asText()).isEqualTo("bike-manager");
        assertThat(yaml.path("tools").size()).isEqualTo(6);
    }

    @Test
    void visibilityAndRolesAreEnforced() throws Exception {
        Session owner = register("owner@example.com");
        Session viewer = member(owner, "viewer@example.com", "VIEWER");
        Session developer = member(owner, "dev@example.com", "DEVELOPER");
        Session outsider = register("outsider@example.com");
        UUID project = createProject(owner, "Secret Plans");

        getAs(outsider, "/api/v1/projects/{id}", project).andExpect(status().isNotFound());
        getAs(outsider, "/api/v1/projects/{id}/tools", project).andExpect(status().isNotFound());
        getAs(outsider, "/api/v1/projects").andExpect(jsonPath("$.totalItems").value(0));

        getAs(viewer, "/api/v1/projects/{id}", project).andExpect(status().isOk())
                .andExpect(jsonPath("$.myRole").value("VIEWER"));
        patchAs(viewer, "/api/v1/projects/{id}", Map.of("name", "Mine"), project).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("forbidden"));
        postAs(viewer, "/api/v1/projects/{id}/tools", staticTool("a", "read", "1"), project)
                .andExpect(status().isForbidden());

        getAs(developer, "/api/v1/projects/{id}", project).andExpect(jsonPath("$.myRole").value("EDITOR"));
        postAs(developer, "/api/v1/projects/{id}/tools", staticTool("b", "read", "1"), project)
                .andExpect(status().isCreated());
        deleteAs(developer, "/api/v1/projects/{id}", project).andExpect(status().isForbidden());

        putAs(owner, "/api/v1/projects/{p}/permissions/{u}", Map.of("role", "EDITOR"), project, viewer.userId())
                .andExpect(status().isOk());
        postAs(viewer, "/api/v1/projects/{id}/tools", staticTool("c", "read", "1"), project)
                .andExpect(status().isCreated());
        putAs(owner, "/api/v1/projects/{p}/permissions/{u}", Map.of("role", "EDITOR"), project, outsider.userId())
                .andExpect(status().isUnprocessableEntity());

        assertThat(auditRows("permission.grant")).hasSize(1);
    }

    @Test
    void apiKeysAreLimitedByScopeAndCannotReview() throws Exception {
        Session owner = register("owner@example.com");
        UUID project = createProject(owner, "Keys");
        UUID tool = UUID.fromString(ok(postAs(owner, "/api/v1/projects/{id}/tools",
                staticTool("wipe", "destructive", "gone"), project)).path("id").asText());

        String readKey = ok(postAs(owner, "/api/v1/projects/{id}/api-keys",
                Map.of("name", "ci", "scopes", List.of("projects:read")), project)).path("key").asText();
        String adminKey = ok(postAs(owner, "/api/v1/projects/{id}/api-keys",
                Map.of("name", "all", "scopes", List.of("*")), project)).path("key").asText();
        assertThat(readKey).matches("mcpf_[A-Za-z0-9]{8}_[A-Za-z0-9]{32}");

        mvc.perform(get("/api/v1/projects/{id}", project).header("X-API-Key", readKey))
                .andExpect(status().isOk());
        mvc.perform(get("/api/v1/projects/{id}", project).header("Authorization", "Bearer " + readKey))
                .andExpect(status().isOk());
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                        .patch("/api/v1/projects/{id}", project).header("X-API-Key", readKey)
                        .contentType("application/json").content("{\"name\":\"x\"}"))
                .andExpect(status().isForbidden());
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                        .post("/api/v1/projects/{p}/tools/{t}/approve", project, tool).header("X-API-Key", adminKey))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("interactive_session_required"));

        JsonNode keys = ok(getAs(owner, "/api/v1/projects/{id}/api-keys", project));
        assertThat(keys.size()).isEqualTo(2);
        assertThat(keys.toString()).doesNotContain(readKey).doesNotContain(adminKey);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM api_keys WHERE key_hash = ?", Integer.class, readKey))
                .isZero();
        assertThat(auditRows("apikey.create")).hasSize(2);
    }

    private static List<String> fieldNames(JsonNode node) {
        List<String> names = new ArrayList<>();
        node.fieldNames().forEachRemaining(names::add);
        return names;
    }
}
