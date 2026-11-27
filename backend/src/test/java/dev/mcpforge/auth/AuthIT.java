package dev.mcpforge.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.emptyString;
import static org.hamcrest.Matchers.not;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import dev.mcpforge.support.IntegrationTest;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;

class AuthIT extends IntegrationTest {

    @Test
    void registerCreatesUserAndPersonalOrganization() throws Exception {
        JsonNode body = json(postAs(null, "/api/v1/auth/register",
                Map.of("email", "Alice@Example.com", "password", PASSWORD, "displayName", "Alice"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.tokenType").value("Bearer"))
                .andExpect(jsonPath("$.expiresIn").value(900))
                .andExpect(jsonPath("$.user.email").value("alice@example.com"))
                .andExpect(jsonPath("$.user.passwordHash").doesNotExist())
                .andExpect(jsonPath("$.memberships[0].role").value("OWNER")));

        Session session = session(body);
        getAs(session, "/api/v1/auth/me").andExpect(status().isOk())
                .andExpect(jsonPath("$.user.id").value(session.userId().toString()))
                .andExpect(jsonPath("$.memberships[0].organizationId").value(session.organizationId().toString()));

        String hash = jdbc.queryForObject("SELECT password_hash FROM users WHERE id = ?", String.class,
                session.userId());
        assertThat(hash).startsWith("$2").doesNotContain(PASSWORD);
        assertThat(auditRows("auth.register")).hasSize(1);
    }

    @Test
    void registrationValidatesPasswordAndUniqueness() throws Exception {
        postAs(null, "/api/v1/auth/register", Map.of("email", "bob@example.com", "password", "short-pass1",
                        "displayName", "Bob"))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.code").value("validation_failed"))
                .andExpect(jsonPath("$.errors[0].field").value("password"));
        postAs(null, "/api/v1/auth/register", Map.of("email", "not-an-email", "password", PASSWORD,
                        "displayName", "Bob"))
                .andExpect(status().isUnprocessableEntity());

        register("bob@example.com");
        postAs(null, "/api/v1/auth/register", Map.of("email", "BOB@example.com", "password", PASSWORD,
                        "displayName", "Bob"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("conflict"));
    }

    @Test
    void loginIsCaseInsensitiveAndRejectsWrongPasswords() throws Exception {
        register("carol@example.com");

        postAs(null, "/api/v1/auth/login", Map.of("email", "CAROL@example.com", "password", PASSWORD))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.accessToken").value(not(emptyString())));
        postAs(null, "/api/v1/auth/login", Map.of("email", "carol@example.com", "password", "wrong-password-123"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("unauthorized"));
        postAs(null, "/api/v1/auth/login", Map.of("email", "nobody@example.com", "password", PASSWORD))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.detail").value("Invalid e-mail address or password"));

        assertThat(auditRows("auth.login")).hasSize(1);
        assertThat(auditRows("auth.login_failed")).hasSize(2)
                .allSatisfy(row -> assertThat(row.get("outcome")).isEqualTo("FAILURE"));
    }

    @Test
    void fiveFailuresLockTheAccount() throws Exception {
        register("dave@example.com");
        Map<String, String> wrong = Map.of("email", "dave@example.com", "password", "not-the-password");

        for (int i = 0; i < 4; i++) {
            postAs(null, "/api/v1/auth/login", wrong).andExpect(status().isUnauthorized())
                    .andExpect(jsonPath("$.code").value("unauthorized"));
        }
        postAs(null, "/api/v1/auth/login", wrong).andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("account_locked"))
                .andExpect(header().exists("Retry-After"));
        postAs(null, "/api/v1/auth/login", Map.of("email", "dave@example.com", "password", PASSWORD))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("account_locked"));

        jdbc.update("UPDATE users SET locked_until = now() - interval '1 second' WHERE email = ?",
                "dave@example.com");
        login("dave@example.com");
    }

    @Test
    void refreshRotatesTokensAndDetectsReuse() throws Exception {
        Session session = register("erin@example.com");

        JsonNode rotated = ok(postAs(null, "/api/v1/auth/refresh", Map.of("refreshToken", session.refreshToken())));
        String next = rotated.path("refreshToken").asText();
        assertThat(next).isNotBlank().isNotEqualTo(session.refreshToken());
        assertThat(rotated.path("accessToken").asText()).isNotBlank();

        JsonNode again = ok(postAs(null, "/api/v1/auth/refresh", Map.of("refreshToken", next)));
        String third = again.path("refreshToken").asText();

        postAs(null, "/api/v1/auth/refresh", Map.of("refreshToken", session.refreshToken()))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("token_reused"));
        postAs(null, "/api/v1/auth/refresh", Map.of("refreshToken", third))
                .andExpect(status().isUnauthorized());

        assertThat(auditRows("auth.token_reuse")).singleElement()
                .satisfies(row -> assertThat(row.get("outcome")).isEqualTo("DENIED"));
        Integer active = jdbc.queryForObject("SELECT count(*) FROM refresh_tokens WHERE revoked_at IS NULL",
                Integer.class);
        assertThat(active).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM refresh_tokens WHERE token_hash = ?", Integer.class,
                session.refreshToken())).as("only hashes are stored").isZero();
    }

    @Test
    void logoutRevokesTheRefreshTokenFamily() throws Exception {
        Session session = register("frank@example.com");

        postAs(null, "/api/v1/auth/logout", Map.of("refreshToken", session.refreshToken()))
                .andExpect(status().isNoContent());
        postAs(null, "/api/v1/auth/refresh", Map.of("refreshToken", session.refreshToken()))
                .andExpect(status().isUnauthorized());
        postAs(null, "/api/v1/auth/logout", Map.of("refreshToken", "unknown")).andExpect(status().isNoContent());
        assertThat(auditRows("auth.logout")).hasSize(1);
    }

    @Test
    void protectedEndpointsRequireAValidToken() throws Exception {
        getAs(null, "/api/v1/projects").andExpect(status().isUnauthorized())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.status").value(401))
                .andExpect(jsonPath("$.code").value("unauthorized"));
        mvc.perform(get("/api/v1/projects").header("Authorization", "Bearer not-a-jwt"))
                .andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/projects").header("X-API-Key", "mcpf_AAAAAAAA_BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB"))
                .andExpect(status().isUnauthorized());
    }
}
