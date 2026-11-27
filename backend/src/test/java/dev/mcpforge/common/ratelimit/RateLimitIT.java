package dev.mcpforge.common.ratelimit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import dev.mcpforge.support.IntegrationTest;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.MediaType;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

class RateLimitIT extends IntegrationTest {

    private static final String PREFIX = "mcpforge-test:rl:" + UUID.randomUUID() + ":";

    @DynamicPropertySource
    static void limits(DynamicPropertyRegistry registry) {
        registry.add("mcpforge.rate-limit.enabled", () -> "true");
        registry.add("mcpforge.rate-limit.key-prefix", () -> PREFIX);
        registry.add("mcpforge.rate-limit.auth-per-minute", () -> "3");
        registry.add("mcpforge.rate-limit.general-per-minute", () -> "8");
        registry.add("mcpforge.rate-limit.ai-per-minute", () -> "2");
    }

    @Autowired
    private StringRedisTemplate redis;

    private static RequestPostProcessor from(String ip) {
        return request -> {
            request.setRemoteAddr(ip);
            return request;
        };
    }

    private MockHttpServletRequestBuilder failedLogin(String ip) throws Exception {
        return post("/api/v1/auth/login").with(from(ip)).contentType(MediaType.APPLICATION_JSON)
                .content(mapper.writeValueAsString(Map.of("email", "x@example.com", "password", "wrong-password-1")));
    }

    @Test
    void loginAttemptsAreLimitedPerIpInRedis() throws Exception {
        for (int i = 0; i < 3; i++) {
            mvc.perform(failedLogin("10.1.1.1")).andExpect(status().isUnauthorized());
        }
        mvc.perform(failedLogin("10.1.1.1"))
                .andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value("rate_limited"))
                .andExpect(header().exists("Retry-After"))
                .andExpect(header().string("X-RateLimit-Limit", "3"));
        mvc.perform(failedLogin("10.1.1.2")).andExpect(status().isUnauthorized());

        assertThat(redis.keys(PREFIX + "auth:10.1.1.1:*")).isNotEmpty();
    }

    @Test
    void authenticatedCallersHaveAGeneralBudgetAndAiHasItsOwn() throws Exception {
        Session user = session(json(mvc.perform(post("/api/v1/auth/register").with(from("10.2.2.2"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(mapper.writeValueAsString(Map.of("email", "budget@example.com", "password", PASSWORD,
                        "displayName", "Budget"))))
                .andExpect(status().isCreated())));

        mvc.perform(get("/api/v1/ai/providers").header("Authorization", user.bearer()));
        mvc.perform(get("/api/v1/ai/providers").header("Authorization", user.bearer()));
        mvc.perform(get("/api/v1/ai/providers").header("Authorization", user.bearer()))
                .andExpect(status().isTooManyRequests())
                .andExpect(header().string("X-RateLimit-Limit", "2"));

        int allowed = 0;
        for (int i = 0; i < 10; i++) {
            int code = mvc.perform(get("/api/v1/auth/me").header("Authorization", user.bearer()))
                    .andReturn().getResponse().getStatus();
            if (code == 200) {
                allowed++;
            } else {
                assertThat(code).isEqualTo(429);
            }
        }
        assertThat(allowed).as("8 per minute minus the AI calls already counted").isEqualTo(6);
    }
}
