package dev.mcpforge.server;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.mcpforge.support.IntegrationTest;
import dev.mcpforge.support.MockService;
import java.io.ByteArrayInputStream;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.zip.ZipInputStream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class ServerIT extends IntegrationTest {

    @BeforeEach
    void mockRuntime() {
        mockGenerate();
        RUNTIME.on("POST", "/v1/servers/[^/]+/start", request -> {
            String serverId = request.path().split("/")[3];
            try {
                JsonNode body = mapper.readTree(request.body());
                return MockService.json(200, runtimeServer(serverId, body.path("projectId").asText(),
                        body.path("versionId").asText(), "STARTING"));
            } catch (Exception e) {
                return MockService.json(400, "{}");
            }
        });
        RUNTIME.on("POST", "/v1/servers/[^/]+/stop", request -> MockService.json(200,
                runtimeServer(request.path().split("/")[3], UUID.randomUUID().toString(),
                        UUID.randomUUID().toString(), "STOPPED")));
    }

    private ObjectNode runtimeServer(String serverId, String projectId, String versionId, String status) {
        ObjectNode server = mapper.createObjectNode();
        server.put("serverId", serverId);
        server.put("projectId", projectId);
        server.put("versionId", versionId);
        server.put("status", status);
        server.put("health", "UNKNOWN");
        server.put("endpointUrl", "http://127.0.0.1:18001/mcp");
        server.put("internalUrl", "http://mcp-" + serverId + ":8000/mcp");
        server.put("driver", "docker");
        server.put("isolation", "container");
        return server;
    }

    @Test
    void startingRequiresAGeneratedVersion() throws Exception {
        Session owner = register("owner@example.com");
        UUID project = importBikeManager(owner);

        postAs(owner, "/api/v1/projects/{id}/servers/start", null, project)
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("no_version"));
        assertThat(RUNTIME.requests()).isEmpty();
    }

    @Test
    void sandboxStartSendsTheLaunchPlanToTheRuntime() throws Exception {
        Session owner = register("owner@example.com");
        UUID project = importBikeManager(owner);
        UUID version = generateVersion(owner, project);

        JsonNode server = json(postAs(owner, "/api/v1/projects/{id}/servers/start", null, project)
                .andExpect(status().isAccepted())
                .andExpect(jsonPath("$.environment").value("development"))
                .andExpect(jsonPath("$.status").value("STARTING"))
                .andExpect(jsonPath("$.endpointUrl").value("http://127.0.0.1:18001/mcp"))
                .andExpect(jsonPath("$.currentVersion.id").value(version.toString())));
        String serverId = server.path("id").asText();

        List<MockService.Recorded> starts = RUNTIME.requests("POST", "/v1/servers/" + serverId + "/start");
        assertThat(starts).hasSize(1);
        assertThat(starts.get(0).headers().get("X-Internal-Token")).isEqualTo("test-runtime-token");
        JsonNode request = mapper.readTree(starts.get(0).body());
        assertThat(request.path("projectId").asText()).isEqualTo(project.toString());
        assertThat(request.path("versionId").asText()).isEqualTo(version.toString());
        assertThat(request.path("language").asText()).isEqualTo("python");
        assertThat(request.path("port").asInt()).isEqualTo(8000);
        assertThat(request.path("devServices").asBoolean()).as("devFixtures stand in for the database").isTrue();
        assertThat(request.path("labels").path("mcpforge.server").asText()).isEqualTo(serverId);

        JsonNode env = request.path("env");
        assertThat(env.path("MCP_TRANSPORT").asText()).isEqualTo("streamable-http");
        assertThat(env.path("MCP_API_KEYS").asText()).matches("mcpsbx_[A-Za-z0-9]{40}");
        assertThat(env.path("MCPFORGE_TELEMETRY_URL").asText())
                .isEqualTo("http://telemetry.test:8090/api/v1/ingest/executions");
        assertThat(env.path("MCPFORGE_API_KEY").asText()).matches("mcpf_[A-Za-z0-9]{8}_[A-Za-z0-9]{32}");
        assertThat(env.path("MCPFORGE_SERVER_ID").asText()).isEqualTo(serverId);
        assertThat(env.has("BIKES_DB_DSN")).isFalse();

        byte[] artifact = Base64.getDecoder().decode(request.path("artifact").asText());
        try (ZipInputStream zip = new ZipInputStream(new ByteArrayInputStream(artifact))) {
            assertThat(zip.getNextEntry()).isNotNull();
        }

        Map<String, Object> key = jdbc.queryForMap("SELECT scopes::text AS scopes, system_managed, project_id "
                + "FROM api_keys WHERE revoked_at IS NULL");
        assertThat(key.get("system_managed")).isEqualTo(true);
        assertThat((String) key.get("scopes")).contains("ingest");
        assertThat(auditRows("server.start")).singleElement()
                .satisfies(row -> assertThat((String) row.get("metadata")).contains("\"versionStatus\": \"GENERATED\""));

        postAs(owner, "/api/v1/projects/{p}/servers/{s}/stop", null, project, serverId)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("STOPPED"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM api_keys WHERE revoked_at IS NULL", Integer.class))
                .as("telemetry key revoked on stop").isZero();
        assertThat(auditRows("server.stop")).hasSize(1);
    }

    @Test
    void configuredCredentialsAreInjectedInsteadOfDevServices() throws Exception {
        Session owner = register("owner@example.com");
        UUID project = importBikeManager(owner);
        generateVersion(owner, project);
        String dsn = "postgresql://bikes:pw-0123456789@db.example.com:5432/bikes";
        postAs(owner, "/api/v1/projects/{id}/credentials",
                Map.of("name", "Bike DB", "envVar", "BIKES_DB_DSN", "value", dsn), project)
                .andExpect(status().isCreated());

        postAs(owner, "/api/v1/projects/{id}/servers/start", Map.of("environment", "development"), project)
                .andExpect(status().isAccepted());

        JsonNode request = mapper.readTree(RUNTIME.requests("POST", "/v1/servers/[^/]+/start").get(0).body());
        assertThat(request.path("env").path("BIKES_DB_DSN").asText()).isEqualTo(dsn);
        assertThat(request.has("devServices")).isFalse();
    }

    @Test
    void missingCredentialsAreReportedBeforeCallingTheRuntime() throws Exception {
        Session owner = register("owner@example.com");
        UUID project = importBikeManager(owner);
        generateVersion(owner, project);

        postAs(owner, "/api/v1/projects/{id}/servers/start", Map.of("environment", "staging"), project)
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("missing_credentials"))
                .andExpect(jsonPath("$.missing[0]").value("BIKES_DB_DSN"))
                .andExpect(jsonPath("$.environment").value("staging"));
        assertThat(RUNTIME.requests()).isEmpty();
    }

    @Test
    void runtimeOutagesAreReportedAndCleanedUp() throws Exception {
        Session owner = register("owner@example.com");
        UUID project = importBikeManager(owner);
        generateVersion(owner, project);
        RUNTIME.reset();
        RUNTIME.onJson("POST", "/v1/servers/[^/]+/start", 503, "{\"detail\":\"docker down\"}");

        postAs(owner, "/api/v1/projects/{id}/servers/start", null, project)
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("runtime_unavailable"));

        assertThat(jdbc.queryForObject("SELECT count(*) FROM api_keys WHERE revoked_at IS NULL", Integer.class))
                .isZero();
        assertThat(auditRows("server.start")).isEmpty();
    }

    @Test
    void operatorsMayStartButViewersMayNot() throws Exception {
        Session owner = register("owner@example.com");
        Session viewer = member(owner, "viewer@example.com", "VIEWER");
        Session operator = member(owner, "ops@example.com", "VIEWER");
        UUID project = importBikeManager(owner);
        generateVersion(owner, project);
        putAs(owner, "/api/v1/projects/{p}/permissions/{u}", Map.of("role", "OPERATOR"), project, operator.userId())
                .andExpect(status().isOk());

        postAs(viewer, "/api/v1/projects/{id}/servers/start", null, project).andExpect(status().isForbidden());
        postAs(operator, "/api/v1/projects/{id}/servers/start", null, project).andExpect(status().isAccepted());
        getAs(viewer, "/api/v1/projects/{id}/servers", project).andExpect(status().isOk())
                .andExpect(jsonPath("$[0].status").value("STARTING"));
    }
}
