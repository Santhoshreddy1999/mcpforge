package dev.mcpforge.common.crypto;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import javax.crypto.Cipher;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * AES-256-GCM with a fresh random 96-bit nonce per encryption and a 128-bit authentication tag.
 * Nonces are never reused because they are random and the number of encryptions per key is far
 * below the 2^32 bound recommended by NIST SP 800-38D.
 */
public class SecretCipher {

    public static final int KEY_BYTES = 32;
    public static final int NONCE_BYTES = 12;
    private static final int TAG_BITS = 128;
    private static final String TRANSFORMATION = "AES/GCM/NoPadding";

    private final SecretKey key;
    private final int keyVersion;

    public SecretCipher(byte[] keyBytes, int keyVersion) {
        if (keyBytes == null || keyBytes.length != KEY_BYTES) {
            throw new IllegalArgumentException("AES-256 requires a 32-byte key");
        }
        this.key = new SecretKeySpec(keyBytes.clone(), "AES");
        this.keyVersion = keyVersion;
    }

    public int keyVersion() {
        return keyVersion;
    }

    public EncryptedValue encrypt(String plaintext) {
        byte[] nonce = RandomTokens.bytes(NONCE_BYTES);
        try {
            Cipher cipher = Cipher.getInstance(TRANSFORMATION);
            cipher.init(Cipher.ENCRYPT_MODE, key, new GCMParameterSpec(TAG_BITS, nonce));
            byte[] ciphertext = cipher.doFinal(plaintext.getBytes(StandardCharsets.UTF_8));
            return new EncryptedValue(ciphertext, nonce, keyVersion);
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("Encryption failed", e);
        }
    }

    public String decrypt(byte[] ciphertext, byte[] nonce) {
        if (ciphertext == null || nonce == null || nonce.length != NONCE_BYTES) {
            throw new SecretDecryptionException("Missing or malformed ciphertext", null);
        }
        try {
            Cipher cipher = Cipher.getInstance(TRANSFORMATION);
            cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(TAG_BITS, nonce));
            return new String(cipher.doFinal(ciphertext), StandardCharsets.UTF_8);
        } catch (GeneralSecurityException e) {
            throw new SecretDecryptionException(
                    "Secret could not be decrypted; MCPFORGE_ENCRYPTION_KEY changed or the data was tampered with", e);
        }
    }

    public static class SecretDecryptionException extends RuntimeException {
        public SecretDecryptionException(String message, Throwable cause) {
            super(message, cause);
        }
    }
}
