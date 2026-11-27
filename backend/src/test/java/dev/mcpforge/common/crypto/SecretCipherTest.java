package dev.mcpforge.common.crypto;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import org.junit.jupiter.api.Test;

class SecretCipherTest {

    private static final byte[] KEY = "0123456789abcdef0123456789abcdef".getBytes(StandardCharsets.US_ASCII);

    private final SecretCipher cipher = new SecretCipher(KEY, 1);

    @Test
    void roundTripsUnicodeSecrets() {
        String secret = "postgresql://bikes:pä$$wörd@db.example.com:5432/bikes";
        EncryptedValue encrypted = cipher.encrypt(secret);

        assertThat(encrypted.nonce()).hasSize(SecretCipher.NONCE_BYTES);
        assertThat(encrypted.keyVersion()).isEqualTo(1);
        assertThat(new String(encrypted.ciphertext(), StandardCharsets.UTF_8)).doesNotContain("bikes");
        assertThat(encrypted.ciphertext()).hasSize(secret.getBytes(StandardCharsets.UTF_8).length + 16);
        assertThat(cipher.decrypt(encrypted.ciphertext(), encrypted.nonce())).isEqualTo(secret);
    }

    @Test
    void usesAFreshNonceForEveryEncryption() {
        EncryptedValue first = cipher.encrypt("same secret");
        EncryptedValue second = cipher.encrypt("same secret");

        assertThat(first.nonce()).isNotEqualTo(second.nonce());
        assertThat(first.ciphertext()).isNotEqualTo(second.ciphertext());
    }

    @Test
    void detectsTampering() {
        EncryptedValue encrypted = cipher.encrypt("sk-live-1234567890");
        byte[] tampered = Arrays.copyOf(encrypted.ciphertext(), encrypted.ciphertext().length);
        tampered[0] ^= 0x01;

        assertThatThrownBy(() -> cipher.decrypt(tampered, encrypted.nonce()))
                .isInstanceOf(SecretCipher.SecretDecryptionException.class)
                .hasMessageNotContaining("sk-live");
    }

    @Test
    void rejectsADifferentKey() {
        EncryptedValue encrypted = cipher.encrypt("secret");
        byte[] otherKey = KEY.clone();
        otherKey[31] ^= 0x01;

        assertThatThrownBy(() -> new SecretCipher(otherKey, 2).decrypt(encrypted.ciphertext(), encrypted.nonce()))
                .isInstanceOf(SecretCipher.SecretDecryptionException.class);
    }

    @Test
    void rejectsMalformedInput() {
        assertThatThrownBy(() -> cipher.decrypt(new byte[16], new byte[4]))
                .isInstanceOf(SecretCipher.SecretDecryptionException.class);
        assertThatThrownBy(() -> new SecretCipher(new byte[16], 1)).isInstanceOf(IllegalArgumentException.class);
    }
}
