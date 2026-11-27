package dev.mcpforge.support;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fasterxml.jackson.dataformat.yaml.YAMLMapper;
import dev.mcpforge.common.crypto.Hashing;
import dev.mcpforge.manifest.ManifestService;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

/**
 * Base class of the MockMvc integration tests: real PostgreSQL ({@code mcpforge_test}, recreated
 * per run) and Redis; generator, runtime and the GitHub API are {@link MockService}s. Tables are
 * emptied before every test.
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
public abstract class IntegrationTest {

    protected static final String PASSWORD = "correct-horse-battery-staple";
    protected static final MockService GENERATOR;
    protected static final MockService RUNTIME;
    protected static final MockService GITHUB;

    static {
        TestDatabase.recreate();
        GENERATOR = MockService.start();
        RUNTIME = MockService.start();
        GITHUB = MockService.start();
    }

    @DynamicPropertySource
    static void serviceUrls(DynamicPropertyRegistry registry) {
        registry.add("mcpforge.generator.url", GENERATOR::url);
        registry.add("mcpforge.runtime.url", RUNTIME::url);
        registry.add("mcpforge.github.api-url", GITHUB::url);
    }

    @Autowired
    protected MockMvc mvc;

    @Autowired
    protected ObjectMapper mapper;

    @Autowired
    protected JdbcTemplate jdbc;

    @BeforeEach
    void resetState() {
        GENERATOR.reset();
        RUNTIME.reset();
        GITHUB.reset();
        List<String> tables = jdbc.queryForList("SELECT tablename FROM pg_tables WHERE schemaname = 'public' "
                + "AND tablename <> 'flyway_schema_history'", String.class);
        jdbc.execute("TRUNCATE TABLE " + String.join(", ", tables) + " RESTART IDENTITY CASCADE");
    }

    /** A signed-in user with the organization created at registration. */
    protected record Session(String token, String refreshToken, UUID userId, UUID organizationId, String email) {

        public String bearer() {
            return "Bearer " + token;
        }
    }

    // ---------------------------------------------------------------------------------------------
    // Requests
    // ---------------------------------------------------------------------------------------------

    protected ResultActions call(MockHttpServletRequestBuilder request, Session session, Object body)
            throws Exception {
        if (session != null) {
            request.header(HttpHeaders.AUTHORIZATION, session.bearer());
        }
        if (body != null) {
            request.contentType(MediaType.APPLICATION_JSON)
                    .content(body instanceof String s ? s : mapper.writeValueAsString(body));
        }
        return mvc.perform(request);
    }

    protected ResultActions getAs(Session session, String path, Object... vars) throws Exception {
        return call(get(path, vars), session, null);
    }

    protected ResultActions postAs(Session session, String path, Object body, Object... vars) throws Exception {
        return call(post(path, vars), session, body == null ? "{}" : body);
    }

    protected ResultActions putAs(Session session, String path, Object body, Object... vars) throws Exception {
        return call(put(path, vars), session, body);
    }

    protected ResultActions patchAs(Session session, String path, Object body, Object... vars) throws Exception {
        return call(patch(path, vars), session, body);
    }

    protected ResultActions deleteAs(Session session, String path, Object... vars) throws Exception {
        return call(delete(path, vars), session, null);
    }

    protected JsonNode json(ResultActions actions) throws Exception {
        MvcResult result = actions.andReturn();
        String content = result.getResponse().getContentAsString(StandardCharsets.UTF_8);
        return content.isEmpty() ? mapper.createObjectNode() : mapper.readTree(content);
    }

    protected JsonNode ok(ResultActions actions) throws Exception {
        return json(actions.andExpect(status().is2xxSuccessful()));
    }

    // ---------------------------------------------------------------------------------------------
    // Fixtures
    // ---------------------------------------------------------------------------------------------

    protected Session register(String email) throws Exception {
        return register(email, "Test " + email.substring(0, email.indexOf('@')));
    }

    protected Session register(String email, String displayName) throws Exception {
        JsonNode body = json(postAs(null, "/api/v1/auth/register",
                Map.of("email", email, "password", PASSWORD, "displayName", displayName))
                .andExpect(status().isCreated()));
        return session(body);
    }

    protected Session login(String email) throws Exception {
        return session(ok(postAs(null, "/api/v1/auth/login", Map.of("email", email, "password", PASSWORD))));
    }

    protected Session session(JsonNode auth) {
        JsonNode memberships = auth.path("memberships");
        UUID org = memberships.isEmpty() ? null : UUID.fromString(memberships.get(0).path("organizationId").asText());
        return new Session(auth.path("accessToken").asText(), auth.path("refreshToken").asText(),
                UUID.fromString(auth.path("user").path("id").asText()), org, auth.path("user").path("email").asText());
    }

    /** Registers {@code email} and adds it to {@code owner}'s organization with {@code role}. */
    protected Session member(Session owner, String email, String role) throws Exception {
        Session user = register(email);
        postAs(owner, "/api/v1/organizations/{org}/members", Map.of("email", email, "role", role),
                owner.organizationId()).andExpect(status().isCreated());
        return new Session(user.token(), user.refreshToken(), user.userId(), owner.organizationId(), email);
    }

    protected UUID createProject(Session session, String name) throws Exception {
        JsonNode project = json(postAs(session, "/api/v1/projects",
                Map.of("name", name, "organizationId", session.organizationId().toString()))
                .andExpect(status().isCreated()));
        return UUID.fromString(project.path("id").asText());
    }

    protected UUID importBikeManager(Session session) throws Exception {
        JsonNode project = json(postAs(session, "/api/v1/projects/import",
                Map.of("manifest", bikeManagerManifest(), "organizationId", session.organizationId().toString()))
                .andExpect(status().isCreated()));
        return UUID.fromString(project.path("id").asText());
    }

    protected UUID toolId(Session session, UUID projectId, String name) throws Exception {
        for (JsonNode tool : ok(getAs(session, "/api/v1/projects/{id}/tools", projectId))) {
            if (name.equals(tool.path("name").asText())) {
                return UUID.fromString(tool.path("id").asText());
            }
        }
        throw new AssertionError("tool " + name + " not found");
    }

    public static ObjectNode bikeManagerManifest() {
        try (InputStream in = IntegrationTest.class.getResourceAsStream("/seed/bike-manager.yaml")) {
            return (ObjectNode) new YAMLMapper().readTree(in);
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    /**
     * Mocks {@code POST /v1/generate}: echoes the manifest and returns a small project whose
     * {@code server.py} lists the tool names, so different manifests produce different files.
     */
    protected void mockGenerate() {
        GENERATOR.on("POST", "/v1/generate", request -> {
            try {
                JsonNode manifest = mapper.readTree(request.body()).path("manifest");
                ObjectNode body = mapper.createObjectNode();
                ArrayNode files = body.putArray("files");
                StringBuilder server = new StringBuilder("# Generated MCP server\n");
                manifest.path("tools").forEach(t -> server.append("TOOL = '").append(t.path("name").asText())
                        .append("'\n"));
                files.addObject().put("path", "server.py").put("content", server.toString())
                        .put("language", "python");
                files.addObject().put("path", "README.md")
                        .put("content", "# " + manifest.path("metadata").path("displayName").asText() + "\n")
                        .put("language", "markdown");
                body.set("manifest", manifest);
                body.set("lint", ManifestService.emptyLint());
                ObjectNode summary = body.putObject("summary");
                summary.put("manifestHash", Hashing.sha256Hex(manifest.toString()));
                summary.put("language", manifest.path("runtime").path("language").asText("python"));
                summary.put("toolCount", manifest.path("tools").size());
                summary.putArray("excludedTools");
                return MockService.json(200, body.toString());
            } catch (IOException e) {
                return MockService.json(400, "{\"detail\":\"bad json\"}");
            }
        });
    }

    protected UUID generateVersion(Session session, UUID projectId) throws Exception {
        JsonNode version = json(postAs(session, "/api/v1/projects/{id}/generate", Map.of("changelog", "test"),
                projectId).andExpect(status().isCreated()));
        return UUID.fromString(version.path("id").asText());
    }

    protected List<Map<String, Object>> auditRows(String action) {
        return jdbc.queryForList("SELECT action, outcome, actor_type, actor_id, organization_id, project_id, "
                + "target_type, target_id, metadata::text AS metadata FROM audit_logs WHERE action = ? "
                + "ORDER BY id", action);
    }
}
