package dev.mcpforge.system;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import dev.mcpforge.support.IntegrationTest;
import java.nio.charset.StandardCharsets;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;

class SystemIT extends IntegrationTest {

    @Test
    void healthReportsEveryComponentWithoutAuthentication() throws Exception {
        GENERATOR.onJson("GET", "/healthz", 200, "{\"status\":\"ok\",\"version\":\"0.3.1\"}");
        RUNTIME.onJson("GET", "/healthz", 503, "{\"detail\":\"docker unavailable at unix:///var/run/docker.sock\"}");

        JsonNode health = json(mvc.perform(get("/api/v1/system/health"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("DEGRADED"))
                .andExpect(jsonPath("$.components.database.status").value("UP"))
                .andExpect(jsonPath("$.components.redis.status").value("UP"))
                .andExpect(jsonPath("$.components.generator.status").value("UP"))
                .andExpect(jsonPath("$.components.generator.version").value("0.3.1"))
                .andExpect(jsonPath("$.components.runtime.status").value("DOWN")));
        assertThat(health.path("components").path("runtime").path("error").asText()).isEqualTo("unreachable");
        assertThat(health.toString()).doesNotContain("docker.sock").doesNotContain("127.0.0.1");
        assertThat(GENERATOR.requests("GET", "/healthz").get(0).headers().get("X-Internal-Token"))
                .isEqualTo("test-generator-token");

        mvc.perform(get("/api/v1/system/health")).andExpect(jsonPath("$.status").value("DEGRADED"));
        assertThat(GENERATOR.requests("GET", "/healthz")).as("results are cached briefly").hasSize(1);

        mvc.perform(get("/actuator/health")).andExpect(status().isOk()).andExpect(jsonPath("$.status").value("UP"));
    }

    @Test
    void infoRequiresAuthenticationAndDescribesFeatures() throws Exception {
        mvc.perform(get("/api/v1/system/info")).andExpect(status().isUnauthorized());
        Session user = register("user@example.com");
        GENERATOR.onJson("GET", "/healthz", 200, "{\"status\":\"ok\",\"version\":\"0.3.1\"}");
        RUNTIME.onJson("GET", "/healthz", 200,
                "{\"status\":\"ok\",\"version\":\"0.2.0\",\"driver\":\"docker\",\"docker\":{\"available\":true,"
                        + "\"version\":\"27.1\"}}");
        GENERATOR.onJson("GET", "/v1/ai/providers", 200, "{\"providers\":[]}");

        getAs(user, "/api/v1/system/info").andExpect(status().isOk())
                .andExpect(jsonPath("$.version").isNotEmpty())
                .andExpect(jsonPath("$.features.registration").value(true))
                .andExpect(jsonPath("$.features.privateNetworks").value(false));
    }

    @Test
    void responsesCarrySecurityHeaders() throws Exception {
        Session user = register("user@example.com");
        getAs(user, "/api/v1/auth/me")
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andExpect(header().string("X-Frame-Options", "DENY"))
                .andExpect(header().string("Referrer-Policy", "no-referrer"))
                .andExpect(header().string("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'"))
                .andExpect(header().exists("Permissions-Policy"))
                .andExpect(header().string("Cache-Control", org.hamcrest.Matchers.containsString("no-store")));
    }

    @Test
    void corsAllowsOnlyTheConfiguredFrontend() throws Exception {
        mvc.perform(options("/api/v1/projects")
                        .header("Origin", "http://localhost:4310")
                        .header("Access-Control-Request-Method", "POST")
                        .header("Access-Control-Request-Headers", "Authorization, Content-Type"))
                .andExpect(status().isOk())
                .andExpect(header().string("Access-Control-Allow-Origin", "http://localhost:4310"))
                .andExpect(header().string("Access-Control-Allow-Methods",
                        org.hamcrest.Matchers.containsString("POST")));

        mvc.perform(options("/api/v1/projects")
                        .header("Origin", "https://evil.example")
                        .header("Access-Control-Request-Method", "POST"))
                .andExpect(status().isForbidden())
                .andExpect(header().doesNotExist("Access-Control-Allow-Origin"));
    }

    @Test
    void oversizedBodiesAreRejected() throws Exception {
        byte[] body = ("{\"email\":\"a@b.c\",\"password\":\"" + "x".repeat(2 * 1024 * 1024) + "\"}")
                .getBytes(StandardCharsets.UTF_8);

        mvc.perform(post("/api/v1/auth/login").contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isPayloadTooLarge())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.code").value("payload_too_large"));
    }

    @Test
    void errorsUseProblemDetails() throws Exception {
        Session user = register("user@example.com");

        getAs(user, "/api/v1/projects/{id}", "not-a-uuid").andExpect(status().isBadRequest())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.status").value(400));
        getAs(user, "/api/v1/does-not-exist").andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("not_found"));
        mvc.perform(post("/api/v1/projects").header("Authorization", user.bearer())
                        .contentType(MediaType.TEXT_PLAIN).content("hello"))
                .andExpect(status().isUnsupportedMediaType())
                .andExpect(jsonPath("$.code").value("unsupported_media_type"));
        call(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete("/api/v1/auth/me"), user,
                null)
                .andExpect(status().isMethodNotAllowed())
                .andExpect(jsonPath("$.code").value("method_not_allowed"));
        mvc.perform(post("/api/v1/auth/login").contentType(MediaType.APPLICATION_JSON).content("{not json"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("malformed_request"));
    }

    @Test
    void openApiDocumentIsPublished() throws Exception {
        String doc = mvc.perform(get("/v3/api-docs")).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);
        JsonNode openApi = mapper.readTree(doc);
        assertThat(openApi.path("info").path("title").asText()).isEqualTo("MCPForge Management API");
        assertThat(openApi.path("paths").has("/api/v1/projects/{projectId}/servers/start")).isTrue();
        assertThat(openApi.path("components").path("securitySchemes").has("bearer")).isTrue();
    }
}
