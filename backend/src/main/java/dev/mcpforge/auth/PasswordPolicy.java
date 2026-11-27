package dev.mcpforge.auth;

import dev.mcpforge.common.errors.ApiException;
import java.nio.charset.StandardCharsets;

/** At least 12 characters; at most 72 UTF-8 bytes because BCrypt ignores everything beyond. */
public final class PasswordPolicy {

    public static final int MIN_LENGTH = 12;
    public static final int MAX_BYTES = 72;

    private PasswordPolicy() {
    }

    public static void validate(String field, String password) {
        if (password == null || password.codePointCount(0, password.length()) < MIN_LENGTH) {
            throw ApiException.validation(field, "Password must be at least " + MIN_LENGTH + " characters long");
        }
        if (password.getBytes(StandardCharsets.UTF_8).length > MAX_BYTES) {
            throw ApiException.validation(field, "Password must not exceed " + MAX_BYTES + " bytes");
        }
        if (password.isBlank()) {
            throw ApiException.validation(field, "Password must not be blank");
        }
    }
}
