package dev.mcpforge.deployment;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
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
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/** Deployments and GitHub pushes require APPROVED versions. */
class ReleaseIT extends IntegrationTest {

    private Session owner;
    private UUID project;
    private UUID version;

    @BeforeEach
    void generated() throws Exception {
        owner = register("owner@example.com");
        project = importBikeManager(owner);
        mockGenerate();
        version = generateVersion(owner, project);
    }

    @Test
    void onlyApprovedVersionsAreDeployed() throws Exception {
        GENERATOR.onJson("POST", "/v1/deployment-bundle", 200, """
                {"files": [{"path": "k8s/deployment.yaml", "content": "kind: Deployment\\n", "language": "yaml"}],
                 "instructions": ["kubectl apply -f k8s/"]}
                """);
        Map<String, Object> request = Map.of("versionId", version.toString(), "target", "kubernetes",
                "environment", "production", "namespace", "bikes", "replicas", 2);

        postAs(owner, "/api/v1/projects/{id}/deployments", request, project)
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("approval_required"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM deployments", Integer.class)).isZero();

        postAs(owner, "/api/v1/projects/{p}/versions/{v}/approve", null, project, version)
                .andExpect(status().isOk());
        JsonNode deployment = json(postAs(owner, "/api/v1/projects/{id}/deployments", request, project)
                .andExpect(status().isAccepted())
                .andExpect(jsonPath("$.status").value("ARTIFACTS_READY"))
                .andExpect(jsonPath("$.target").value("kubernetes")));

        JsonNode bundleRequest = mapper.readTree(GENERATOR.requests("POST", "/v1/deployment-bundle").get(0).body());
        assertThat(bundleRequest.path("target").asText()).isEqualTo("kubernetes");
        assertThat(bundleRequest.path("namespace").asText()).isEqualTo("bikes");
        assertThat(bundleRequest.path("replicas").asInt()).isEqualTo(2);

        byte[] zip = mvc.perform(get("/api/v1/projects/{p}/deployments/{d}/artifacts", project,
                        deployment.path("id").asText()).header("Authorization", owner.bearer()))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsByteArray();
        assertThat(entries(zip)).contains("server.py", "README.md", "k8s/deployment.yaml");
        assertThat(auditRows("deployment.create")).hasSize(1);
    }

    @Test
    void approvedVersionsArePushedToGitHub() throws Exception {
        UUID credential = UUID.fromString(ok(postAs(owner, "/api/v1/projects/{id}/credentials",
                Map.of("name", "GitHub", "envVar", "GITHUB_TOKEN", "value", "ghp_testtoken0123456789abcdef"),
                project)).path("id").asText());
        putAs(owner, "/api/v1/projects/{id}/repository", Map.of("repository", "acme/bike-mcp",
                "directory", "servers/bikes", "credentialId", credential.toString()), project)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.branch").value("main"));

        postAs(owner, "/api/v1/projects/{p}/versions/{v}/push", null, project, version)
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("approval_required"));

        GITHUB.onJson("GET", "/repos/acme/bike-mcp/git/ref/heads/main", 200, "{\"object\":{\"sha\":\"parent1\"}}");
        GITHUB.onJson("GET", "/repos/acme/bike-mcp/git/commits/parent1", 200, "{\"tree\":{\"sha\":\"tree1\"}}");
        GITHUB.onJson("GET", "/repos/acme/bike-mcp/git/trees/tree1", 200, """
                {"truncated": false, "tree": [
                  {"path": "servers/bikes/old.py", "type": "blob", "mode": "100644"},
                  {"path": "README.md", "type": "blob", "mode": "100644"}]}
                """);
        GITHUB.onJson("POST", "/repos/acme/bike-mcp/git/trees", 201, "{\"sha\":\"tree2\"}");
        GITHUB.onJson("POST", "/repos/acme/bike-mcp/git/commits", 201,
                "{\"sha\":\"commit2\",\"html_url\":\"https://github.com/acme/bike-mcp/commit/commit2\"}");
        GITHUB.on("PATCH", "/repos/acme/bike-mcp/git/refs/heads/main", r -> MockService.json(200, "{}"));

        postAs(owner, "/api/v1/projects/{p}/versions/{v}/approve", null, project, version)
                .andExpect(status().isOk());
        postAs(owner, "/api/v1/projects/{p}/versions/{v}/push", Map.of("message", "Release 0.1.0"), project,
                version)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.commitSha").value("commit2"))
                .andExpect(jsonPath("$.commitUrl").value("https://github.com/acme/bike-mcp/commit/commit2"));

        MockService.Recorded tree = GITHUB.requests("POST", "/repos/acme/bike-mcp/git/trees").get(0);
        assertThat(tree.headers().get("Authorization")).isEqualTo("Bearer ghp_testtoken0123456789abcdef");
        JsonNode entries = mapper.readTree(tree.body()).path("tree");
        assertThat(entries.findValuesAsText("path")).containsExactlyInAnyOrder("servers/bikes/server.py",
                "servers/bikes/README.md", "servers/bikes/old.py");
        for (JsonNode entry : entries) {
            if (entry.path("path").asText().equals("servers/bikes/old.py")) {
                assertThat(entry.get("sha").isNull()).as("stale files are deleted").isTrue();
            }
        }
        JsonNode commit = mapper.readTree(GITHUB.requests("POST", "/repos/acme/bike-mcp/git/commits").get(0).body());
        assertThat(commit.path("message").asText()).isEqualTo("Release 0.1.0");
        assertThat(commit.path("parents").get(0).asText()).isEqualTo("parent1");

        getAs(owner, "/api/v1/projects/{id}/repository", project)
                .andExpect(jsonPath("$.lastCommitSha").value("commit2"));
        assertThat(auditRows("version.push")).singleElement()
                .satisfies(row -> assertThat((String) row.get("metadata")).doesNotContain("ghp_"));
    }

    private static List<String> entries(byte[] zip) throws Exception {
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
