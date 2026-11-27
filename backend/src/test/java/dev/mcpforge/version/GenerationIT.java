package dev.mcpforge.version;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import dev.mcpforge.support.IntegrationTest;
import dev.mcpforge.support.MockService;
import java.io.ByteArrayInputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.junit.jupiter.api.Test;

class GenerationIT extends IntegrationTest {

    @Test
    void generateStoresAVersionWithItsArtifact() throws Exception {
        Session owner = register("owner@example.com");
        UUID project = importBikeManager(owner);
        mockGenerate();

        JsonNode version = json(postAs(owner, "/api/v1/projects/{id}/generate", Map.of("changelog", "First cut"),
                project).andExpect(status().isCreated())
                .andExpect(jsonPath("$.versionNumber").value(1))
                .andExpect(jsonPath("$.semver").value("0.1.0"))
                .andExpect(jsonPath("$.status").value("GENERATED"))
                .andExpect(jsonPath("$.toolCount").value(6))
                .andExpect(jsonPath("$.fileCount").value(2))
                .andExpect(jsonPath("$.changelog").value("First cut")));
        UUID versionId = UUID.fromString(version.path("id").asText());

        List<MockService.Recorded> calls = GENERATOR.requests("POST", "/v1/generate");
        assertThat(calls).hasSize(1);
        assertThat(calls.get(0).headers().get("X-Internal-Token")).isEqualTo("test-generator-token");
        JsonNode sent = mapper.readTree(calls.get(0).body()).path("manifest");
        assertThat(sent.path("metadata").path("name").asText()).isEqualTo("bike-manager");
        assertThat(sent.path("tools").get(2).path("approval").path("status").asText()).isEqualTo("pending");

        JsonNode detail = ok(getAs(owner, "/api/v1/projects/{p}/versions/{v}", project, versionId));
        assertThat(detail.path("manifest").path("tools").size()).isEqualTo(6);
        assertThat(detail.path("files").findValuesAsText("path")).containsExactly("server.py", "README.md");

        getAs(owner, "/api/v1/projects/{p}/versions/{v}/files/content?path=server.py", project, versionId)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.language").value("python"))
                .andExpect(jsonPath("$.content").value(org.hamcrest.Matchers.containsString("add_fuel_entry")));
        getAs(owner, "/api/v1/projects/{p}/versions/{v}/files/content?path=nope.py", project, versionId)
                .andExpect(status().isNotFound());

        byte[] zip = mvc.perform(get("/api/v1/projects/{p}/versions/{v}/download", project, versionId)
                        .header("Authorization", owner.bearer()))
                .andExpect(status().isOk())
                .andExpect(content().contentType("application/zip"))
                .andReturn().getResponse().getContentAsByteArray();
        assertThat(zipEntries(zip)).containsExactlyInAnyOrder("server.py", "README.md");

        assertThat(auditRows("version.generate")).singleElement()
                .satisfies(row -> assertThat(row.get("target_id")).isEqualTo(versionId.toString()));
    }

    @Test
    void versionsGetNewSemversDiffsAndApprovals() throws Exception {
        Session owner = register("owner@example.com");
        Session developer = member(owner, "dev@example.com", "DEVELOPER");
        UUID project = importBikeManager(owner);
        mockGenerate();

        UUID first = generateVersion(developer, project);
        postAs(owner, "/api/v1/projects/{id}/tools", Map.of("name", "ping", "description", "Health check",
                "handler", Map.of("type", "static", "value", "pong")), project).andExpect(status().isCreated());
        JsonNode second = ok(postAs(developer, "/api/v1/projects/{id}/generate", null, project));
        UUID secondId = UUID.fromString(second.path("id").asText());
        assertThat(second.path("semver").asText()).isEqualTo("0.1.1");
        assertThat(second.path("versionNumber").asInt()).isEqualTo(2);

        postAs(developer, "/api/v1/projects/{id}/generate", Map.of("semver", "0.1.1"), project)
                .andExpect(status().isConflict());
        postAs(developer, "/api/v1/projects/{id}/generate", Map.of("semver", "v1"), project)
                .andExpect(status().isUnprocessableEntity());

        JsonNode diff = ok(getAs(owner, "/api/v1/projects/{p}/versions/{a}/diff/{b}", project, first, secondId));
        assertThat(diff.path("files")).hasSize(1);
        assertThat(diff.path("files").get(0).path("path").asText()).isEqualTo("server.py");
        assertThat(diff.path("files").get(0).path("diff").asText()).contains("+TOOL = 'ping'");

        postAs(developer, "/api/v1/projects/{p}/versions/{v}/approve", null, project, first)
                .andExpect(status().isForbidden());
        postAs(owner, "/api/v1/projects/{p}/versions/{v}/approve", Map.of("note", "ok"), project, first)
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("APPROVED"));
        postAs(owner, "/api/v1/projects/{p}/versions/{v}/approve", null, project, secondId)
                .andExpect(status().isOk());
        getAs(owner, "/api/v1/projects/{p}/versions/{v}", project, first)
                .andExpect(jsonPath("$.status").value("SUPERSEDED"));
        postAs(owner, "/api/v1/projects/{p}/versions/{v}/approve", null, project, first)
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("invalid_state"));

        JsonNode versions = ok(getAs(developer, "/api/v1/projects/{id}/versions", project));
        assertThat(versions.findValuesAsText("status")).containsExactly("APPROVED", "SUPERSEDED");
        assertThat(auditRows("version.approve")).hasSize(2);
    }

    @Test
    void generatorFailuresAreMappedToProblems() throws Exception {
        Session owner = register("owner@example.com");
        UUID project = importBikeManager(owner);

        GENERATOR.onJson("POST", "/v1/generate", 503, "{\"detail\":\"busy\"}");
        postAs(owner, "/api/v1/projects/{id}/generate", null, project)
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("generator_unavailable"));

        GENERATOR.onJson("POST", "/v1/generate", 422, """
                {"detail": "Lint failed", "code": "lint_failed",
                 "lint": {"errors": [{"code": "E001", "path": "tools[0]", "message": "bad"}], "warnings": []}}
                """);
        postAs(owner, "/api/v1/projects/{id}/generate", null, project)
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("lint_failed"))
                .andExpect(jsonPath("$.lint.errors[0].code").value("E001"));

        assertThat(jdbc.queryForObject("SELECT count(*) FROM server_versions", Integer.class)).isZero();
    }

    @Test
    void validationIsDelegatedToTheGenerator() throws Exception {
        Session owner = register("owner@example.com");
        UUID project = importBikeManager(owner);
        GENERATOR.onJson("POST", "/v1/validate", 200, """
                {"valid": true, "lint": {"errors": [], "warnings": [{"code": "W100", "message": "hint"}]},
                 "schemaErrors": []}
                """);

        postAs(owner, "/api/v1/projects/{id}/validate", null, project)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.valid").value(true))
                .andExpect(jsonPath("$.lint.warnings[0].code").value("W100"));
        assertThat(GENERATOR.requests("POST", "/v1/validate")).hasSize(1);

        GENERATOR.onJson("POST", "/v1/validate", 503, "{\"detail\":\"starting\"}");
        postAs(owner, "/api/v1/projects/{id}/validate", null, project)
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("generator_unavailable"));
    }

    private static List<String> zipEntries(byte[] zip) throws Exception {
        List<String> names = new ArrayList<>();
        try (ZipInputStream in = new ZipInputStream(new ByteArrayInputStream(zip))) {
            ZipEntry entry;
            while ((entry = in.getNextEntry()) != null) {
                names.add(entry.getName());
            }
        }
        return names;
    }
}
