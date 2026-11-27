package dev.mcpforge.project;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import dev.mcpforge.support.IntegrationTest;
import dev.mcpforge.template.TemplateService;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

class WorkspaceIT extends IntegrationTest {

    @Autowired
    TemplateService templates;

    @Test
    void organizationMembershipFollowsTheOwnerRules() throws Exception {
        Session owner = register("owner@example.com");
        Session admin = register("admin@example.com");
        Session dev = register("dev@example.com");
        String members = "/api/v1/organizations/" + owner.organizationId() + "/members";

        postAs(owner, members, Map.of("email", "admin@example.com", "role", "ADMIN"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.role").value("ADMIN"));
        postAs(owner, members, Map.of("email", "admin@example.com", "role", "ADMIN"))
                .andExpect(status().isConflict());
        postAs(owner, members, Map.of("email", "nobody@example.com", "role", "VIEWER"))
                .andExpect(status().isNotFound());

        postAs(admin, members, Map.of("email", "dev@example.com", "role", "OWNER"))
                .andExpect(status().isForbidden());
        postAs(admin, members, Map.of("email", "dev@example.com", "role", "DEVELOPER"))
                .andExpect(status().isCreated());
        patchAs(dev, members + "/" + admin.userId(), Map.of("role", "VIEWER")).andExpect(status().isForbidden());

        patchAs(owner, members + "/" + owner.userId(), Map.of("role", "ADMIN"))
                .andExpect(status().isConflict());
        deleteAs(admin, members + "/" + owner.userId()).andExpect(status().isForbidden());

        JsonNode list = ok(getAs(dev, members));
        assertThat(list.findValuesAsText("email"))
                .containsExactlyInAnyOrder("owner@example.com", "admin@example.com", "dev@example.com");

        deleteAs(admin, members + "/" + dev.userId()).andExpect(status().isNoContent());
        getAs(dev, members).andExpect(status().isNotFound());
        assertThat(auditRows("member.add")).hasSize(2);
        assertThat(auditRows("member.remove")).hasSize(1);
    }

    @Test
    void cloningCopiesTheDesignButResetsWriteApprovals() throws Exception {
        Session owner = register("owner@example.com");
        UUID project = importBikeManager(owner);
        UUID writeTool = toolId(owner, project, "add_fuel_entry");
        postAs(owner, "/api/v1/projects/{p}/tools/{t}/approve", Map.of("comment", "ok"), project, writeTool)
                .andExpect(status().isOk());
        postAs(owner, "/api/v1/projects/{id}/credentials", Map.of("name", "Bike DB", "envVar", "BIKES_DB_DSN",
                "value", "postgresql://u:p@db/bikes"), project).andExpect(status().isCreated());

        JsonNode clone = ok(postAs(owner, "/api/v1/projects/{id}/clone", Map.of("name", "Bike Manager Copy"),
                project));
        UUID copy = UUID.fromString(clone.path("id").asText());
        assertThat(copy).isNotEqualTo(project);
        assertThat(clone.path("name").asText()).isEqualTo("Bike Manager Copy");

        JsonNode tools = ok(getAs(owner, "/api/v1/projects/{id}/tools", copy));
        assertThat(tools.isArray()).isTrue();
        assertThat(tools).hasSize(6);
        for (JsonNode tool : tools) {
            String expected = "read".equals(tool.path("operation").asText()) ? "not_required" : "pending";
            assertThat(tool.path("approval").path("status").asText()).as(tool.path("name").asText())
                    .isEqualTo(expected);
        }
        assertThat(ok(getAs(owner, "/api/v1/projects/{id}/credentials", copy))).isEmpty();
        assertThat(ok(getAs(owner, "/api/v1/projects/{id}/integrations", copy)).findValuesAsText("key"))
                .contains("bikes_db");
    }

    @Test
    void environmentsRejectVariablesDeclaredSecret() throws Exception {
        Session owner = register("owner@example.com");
        UUID project = importBikeManager(owner);

        putAs(owner, "/api/v1/projects/{id}/environments/staging", Map.of("variables",
                Map.of("BIKES_DB_DSN", "postgresql://u:p@db/bikes")), project)
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("secret_variable"))
                .andExpect(jsonPath("$.errors[0].field").value("variables.BIKES_DB_DSN"));

        putAs(owner, "/api/v1/projects/{id}/environments/staging", Map.of("variables",
                Map.of("LOG_LEVEL", "debug")), project)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.variables.LOG_LEVEL").value("debug"));
        JsonNode environments = ok(getAs(owner, "/api/v1/projects/{id}/environments", project));
        assertThat(environments.findValuesAsText("name")).contains("staging");

        deleteAs(owner, "/api/v1/projects/{id}/environments/staging", project).andExpect(status().isNoContent());
        assertThat(ok(getAs(owner, "/api/v1/projects/{id}/environments", project)).findValuesAsText("name"))
                .doesNotContain("staging");
    }

    @Test
    void templatesAreProxiedAndCached() throws Exception {
        templates.evictAll();
        Session user = register("user@example.com");
        GENERATOR.onJson("GET", "/v1/templates", 200, """
                [{"id": "bike-manager", "name": "Bike Manager", "description": "Rent bikes", "category": "demo",
                  "toolCount": 6}]
                """);

        getAs(user, "/api/v1/templates").andExpect(status().isOk()).andExpect(jsonPath("$[0].id")
                .value("bike-manager"));
        getAs(user, "/api/v1/templates").andExpect(status().isOk());
        assertThat(GENERATOR.requests("GET", "/v1/templates")).hasSize(1);

        templates.evictAll();
        GENERATOR.onJson("GET", "/v1/templates", 503, "{\"detail\": \"down\"}");
        getAs(user, "/api/v1/templates")
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("generator_unavailable"));
    }

    @Test
    void integrationUrlsMustPassTheSsrfGuard() throws Exception {
        Session owner = register("owner@example.com");
        UUID project = importBikeManager(owner);

        postAs(owner, "/api/v1/projects/{id}/import/openapi", Map.of("url", "http://10.0.0.5/openapi.json"),
                project)
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("url_not_allowed"));
        assertThat(GENERATOR.requests()).isEmpty();
    }
}
