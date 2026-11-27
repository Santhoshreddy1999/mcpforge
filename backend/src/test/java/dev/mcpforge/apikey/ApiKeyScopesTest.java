package dev.mcpforge.apikey;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.mcpforge.common.errors.ApiException;
import java.util.List;
import org.junit.jupiter.api.Test;

class ApiKeyScopesTest {

    @Test
    void scopesAreDeduplicatedAndCanonicallyOrdered() {
        assertThat(ApiKeyService.normalizeScopes(List.of("ingest", " projects:read ", "ingest", "*")))
                .containsExactly("projects:read", "ingest", "*");
    }

    @Test
    void unknownScopesAreRejected() {
        assertThatThrownBy(() -> ApiKeyService.normalizeScopes(List.of("projects:read", "admin")))
                .isInstanceOfSatisfying(ApiException.class, e -> {
                    assertThat(e.status().value()).isEqualTo(422);
                    assertThat(e.detail()).contains("Unknown scope 'admin'");
                });
    }
}
