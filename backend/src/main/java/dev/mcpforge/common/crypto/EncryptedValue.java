package dev.mcpforge.common.crypto;

public record EncryptedValue(byte[] ciphertext, byte[] nonce, int keyVersion) {
}
