package dev.mcpforge.common.crypto;

import java.security.SecureRandom;
import java.util.Base64;

public final class RandomTokens {

    private static final SecureRandom RANDOM = new SecureRandom();
    private static final char[] ALPHANUMERIC =
            "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789".toCharArray();

    private RandomTokens() {
    }

    public static byte[] bytes(int length) {
        byte[] out = new byte[length];
        RANDOM.nextBytes(out);
        return out;
    }

    /** URL-safe, unpadded Base64 of {@code byteLength} random bytes. */
    public static String base64Url(int byteLength) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes(byteLength));
    }

    /** Uniformly distributed alphanumeric string ({@link SecureRandom#nextInt(int)} is unbiased). */
    public static String alphanumeric(int length) {
        char[] out = new char[length];
        for (int i = 0; i < length; i++) {
            out[i] = ALPHANUMERIC[RANDOM.nextInt(ALPHANUMERIC.length)];
        }
        return new String(out);
    }
}
