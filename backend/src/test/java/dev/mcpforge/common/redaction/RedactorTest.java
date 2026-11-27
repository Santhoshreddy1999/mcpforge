package dev.mcpforge.common.redaction;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.Test;

class RedactorTest {

    private final ObjectMapper mapper = new ObjectMapper();
    private final Redactor redactor = new Redactor(mapper);

    @Test
    void masksValuesOfSecretKeys() throws Exception {
        JsonNode input = mapper.readTree("""
                {"user": "alice", "password": "hunter2", "apiKey": "abc", "Authorization": "Bearer xyz",
                 "nested": {"client_secret": "s3cr3t", "count": 3},
                 "credentials": {"user": "bob", "pin": 1234},
                 "sessionId": null}
                """);

        JsonNode out = redactor.redact(input);

        assertThat(out.path("user").asText()).isEqualTo("alice");
        assertThat(out.path("password").asText()).isEqualTo(Redactor.MASK);
        assertThat(out.path("apiKey").asText()).isEqualTo(Redactor.MASK);
        assertThat(out.path("Authorization").asText()).isEqualTo(Redactor.MASK);
        assertThat(out.path("nested").path("client_secret").asText()).isEqualTo(Redactor.MASK);
        assertThat(out.path("nested").path("count").asInt()).isEqualTo(3);
        assertThat(out.path("credentials").path("user").asText()).isEqualTo(Redactor.MASK);
        assertThat(out.path("credentials").path("pin").asText()).isEqualTo(Redactor.MASK);
        assertThat(out.path("sessionId").isNull()).isTrue();
        assertThat(input.path("password").asText()).as("input untouched").isEqualTo("hunter2");
    }

    @Test
    void masksSecretsInsideStrings() {
        String jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dGVzdHNpZ25hdHVyZTEyMw";
        assertThat(redactor.redact("Authorization: Bearer abcdef123456")).doesNotContain("abcdef123456");
        assertThat(redactor.redact("key mcpf_AbCd1234_0123456789abcdefghijABCDEFGHIJ01 used"))
                .isEqualTo("key [REDACTED] used");
        assertThat(redactor.redact("sandbox mcpsbx_0123456789abcdefXYZ")).doesNotContain("mcpsbx_0123");
        assertThat(redactor.redact("connect postgresql://bikes:hunter2@db:5432/bikes failed"))
                .isEqualTo("connect postgresql://[REDACTED]@db:5432/bikes failed");
        assertThat(redactor.redact("DB_PASSWORD=hunter2 retry")).isEqualTo("DB_PASSWORD=[REDACTED] retry");
        assertThat(redactor.redact("token: \"abc def\"")).isEqualTo("token: [REDACTED]");
        assertThat(redactor.redact("using sk-proj-ABCDEFGHIJKLMNOPQRSTUV")).isEqualTo("using [REDACTED]");
        assertThat(redactor.redact("jwt " + jwt)).isEqualTo("jwt [REDACTED]");
        assertThat(redactor.redact("-----BEGIN RSA PRIVATE KEY-----\nMIIE\n-----END RSA PRIVATE KEY-----"))
                .isEqualTo(Redactor.MASK);
        assertThat(redactor.redact("nothing to hide here")).isEqualTo("nothing to hide here");
    }

    @Test
    void redactsStringsNestedInArrays() throws Exception {
        JsonNode out = redactor.redact(mapper.readTree("[\"ok\", \"password=abc\", {\"token\": 5}]"));
        assertThat(out.get(0).asText()).isEqualTo("ok");
        assertThat(out.get(1).asText()).isEqualTo("password=[REDACTED]");
        assertThat(out.get(2).path("token").asText()).isEqualTo(Redactor.MASK);
    }

    @Test
    void previewShortensLongStringsAndCapsSize() {
        ObjectNode args = mapper.createObjectNode();
        args.put("note", "x".repeat(1000));
        args.put("secret", "value");
        JsonNode preview = redactor.preview(args);
        assertThat(preview.path("note").asText()).hasSize(257).endsWith("…");
        assertThat(preview.path("secret").asText()).isEqualTo(Redactor.MASK);

        ObjectNode big = mapper.createObjectNode();
        for (int i = 0; i < 40; i++) {
            big.put("field" + i, "y".repeat(200));
        }
        JsonNode truncated = redactor.preview(big);
        assertThat(truncated.path("_truncated").asBoolean()).isTrue();
        assertThat(truncated.path("_preview").asText().getBytes(java.nio.charset.StandardCharsets.UTF_8).length)
                .isLessThanOrEqualTo(Redactor.PREVIEW_MAX_BYTES);
        assertThat(redactor.preview(null)).isNull();
    }

    @Test
    void truncatesOnCharacterBoundaries() {
        String value = "é".repeat(10);
        String truncated = Redactor.truncateUtf8(value, 5);
        assertThat(truncated).isEqualTo("éé…");
    }
}
