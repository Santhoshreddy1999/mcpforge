package dev.mcpforge.credential;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import dev.mcpforge.common.crypto.Hashing;
import dev.mcpforge.support.IntegrationTest;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.http.MediaType;

@ExtendWith(OutputCaptureExtension.class)
class CredentialIT extends IntegrationTest {

    private static final String SECRET = "postgresql://bikes:Sup3rS3cretPw@db.internal:5432/bikes";
    private static final String ROTATED = "postgresql://bikes:An0therS3cret@db.internal:5432/bikes";

    @Test
    void valuesAreWriteOnlyAndEncryptedAtRest(CapturedOutput output) throws Exception {
        Session owner = register("owner@example.com");
        UUID project = createProject(owner, "Bikes");

        String createBody = json(postAs(owner, "/api/v1/projects/{id}/credentials",
                Map.of("name", "Bike DB", "envVar", "BIKES_DB_DSN", "value", SECRET), project)
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.value").doesNotExist())
                .andExpect(jsonPath("$.provider").value("ENCRYPTED"))
                .andExpect(jsonPath("$.fingerprint").value(Hashing.sha256Hex(SECRET).substring(0, 8)))
                .andExpect(jsonPath("$.last4").value("ikes"))).toString();
        UUID credential = UUID.fromString(mapper.readTree(createBody).path("id").asText());

        String listBody = ok(getAs(owner, "/api/v1/projects/{id}/credentials", project)).toString();

        JsonNode rotated = ok(putAs(owner, "/api/v1/projects/{p}/credentials/{c}", Map.of("value", ROTATED),
                project, credential));
        assertThat(rotated.path("fingerprint").asText()).isEqualTo(Hashing.sha256Hex(ROTATED).substring(0, 8));
        assertThat(rotated.path("rotatedAt").isNull()).isFalse();

        Map<String, Object> row = jdbc.queryForMap("SELECT * FROM credentials WHERE id = ?", credential);
        byte[] ciphertext = (byte[]) row.get("ciphertext");
        assertThat(new String(ciphertext, StandardCharsets.ISO_8859_1)).doesNotContain("S3cret");
        assertThat(row.values().stream().map(String::valueOf)).noneMatch(v -> v.contains("S3cret"));

        List<Map<String, Object>> audits = jdbc.queryForList(
                "SELECT action, metadata::text AS metadata FROM audit_logs WHERE action LIKE 'credential.%'");
        assertThat(audits).extracting(r -> r.get("action")).containsExactly("credential.create", "credential.rotate");
        assertThat(audits).extracting(r -> (String) r.get("metadata")).noneMatch(m -> m.contains("S3cret"));

        for (String body : List.of(createBody, listBody, rotated.toString(), output.getAll())) {
            assertThat(body).doesNotContain("Sup3rS3cretPw").doesNotContain("An0therS3cret");
        }

        deleteAs(owner, "/api/v1/projects/{p}/credentials/{c}", project, credential)
                .andExpect(status().isNoContent());
        assertThat(auditRows("credential.delete")).hasSize(1);
    }

    @Test
    void shortValuesExposeNoSuffixAndExternalReferencesStoreNoSecret() throws Exception {
        Session owner = register("owner@example.com");
        UUID project = createProject(owner, "Refs");

        postAs(owner, "/api/v1/projects/{id}/credentials",
                Map.of("name", "Pin", "envVar", "SHORT_PIN", "value", "12345678901"), project)
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.last4").doesNotExist());

        postAs(owner, "/api/v1/projects/{id}/credentials", Map.of("name", "Vault", "envVar", "API_TOKEN",
                "externalRef", "vault://kv/data/bikes#token", "environment", "production"), project)
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.provider").value("EXTERNAL"))
                .andExpect(jsonPath("$.externalRef").value("vault://kv/data/bikes#token"))
                .andExpect(jsonPath("$.environment").value("production"))
                .andExpect(jsonPath("$.fingerprint").doesNotExist());

        postAs(owner, "/api/v1/projects/{id}/credentials", Map.of("name", "Both", "envVar", "BOTH",
                "value", "abc", "externalRef", "vault://x"), project)
                .andExpect(status().isUnprocessableEntity());
        postAs(owner, "/api/v1/projects/{id}/credentials", Map.of("name", "None", "envVar", "NONE"), project)
                .andExpect(status().isUnprocessableEntity());
        postAs(owner, "/api/v1/projects/{id}/credentials",
                Map.of("name", "Dup", "envVar", "SHORT_PIN", "value", "x"), project)
                .andExpect(status().isConflict());
        postAs(owner, "/api/v1/projects/{id}/credentials",
                Map.of("name", "Bad", "envVar", "lower-case", "value", "x"), project)
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.errors[0].field").value("envVar"));
    }

    @Test
    void viewersCannotWriteAndOutsidersCannotSee() throws Exception {
        Session owner = register("owner@example.com");
        Session viewer = member(owner, "viewer@example.com", "VIEWER");
        Session outsider = register("outsider@example.com");
        UUID project = createProject(owner, "Locked");

        postAs(viewer, "/api/v1/projects/{id}/credentials",
                Map.of("name", "Key", "envVar", "API_KEY", "value", SECRET), project)
                .andExpect(status().isForbidden());
        getAs(viewer, "/api/v1/projects/{id}/credentials", project).andExpect(status().isOk());
        getAs(outsider, "/api/v1/projects/{id}/credentials", project).andExpect(status().isNotFound());
    }

    @Test
    void malformedBodiesDoNotEchoSecrets(CapturedOutput output) throws Exception {
        Session owner = register("owner@example.com");
        UUID project = createProject(owner, "Malformed");

        String response = mvc.perform(post("/api/v1/projects/{id}/credentials", project)
                        .header("Authorization", owner.bearer())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"x\",\"envVar\":\"API_KEY\",\"value\":\"Sup3rS3cretPw\""))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("malformed_request"))
                .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);

        assertThat(response).doesNotContain("Sup3rS3cretPw");
        assertThat(output.getAll()).doesNotContain("Sup3rS3cretPw");
    }
}
