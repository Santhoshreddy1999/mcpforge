package dev.mcpforge.credential;

import static org.assertj.core.api.Assertions.assertThat;

import dev.mcpforge.common.crypto.Hashing;
import org.junit.jupiter.api.Test;

class SecretFormatsTest {

    @Test
    void fingerprintIsTheFirstEightHexCharsOfSha256() {
        String value = "postgresql://bikes:secret@db:5432/bikes";
        assertThat(CredentialService.fingerprint(value)).hasSize(8).matches("[0-9a-f]{8}")
                .isEqualTo(Hashing.sha256Hex(value).substring(0, 8));
    }

    @Test
    void lastFourCharactersOnlyForLongValues() {
        assertThat(CredentialService.last4("sk-0123456789")).isEqualTo("6789");
        assertThat(CredentialService.last4("123456789012")).isEqualTo("9012");
        assertThat(CredentialService.last4("12345678901")).isNull();
        assertThat(CredentialService.last4("short")).isNull();
    }
}
