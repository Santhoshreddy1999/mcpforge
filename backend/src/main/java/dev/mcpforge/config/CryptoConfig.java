package dev.mcpforge.config;

import dev.mcpforge.common.crypto.Hashing;
import dev.mcpforge.common.crypto.RandomTokens;
import dev.mcpforge.common.crypto.SecretCipher;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;

/**
 * Resolves the two platform secrets. Outside the {@code dev} profile both must be configured;
 * startup fails otherwise so that a production deployment can never run on generated keys.
 */
@Configuration
public class CryptoConfig {

    private static final Logger log = LoggerFactory.getLogger(CryptoConfig.class);
    static final int MIN_JWT_SECRET_BYTES = 32;
    private static final String DEV_KEY_SEED = "mcpforge-dev-encryption-key/not-for-production";

    @Bean
    SecretCipher secretCipher(McpforgeProperties properties, Environment environment) {
        String configured = properties.security().encryptionKey();
        if (configured != null && !configured.isBlank()) {
            byte[] key;
            try {
                key = Base64.getDecoder().decode(configured.trim());
            } catch (IllegalArgumentException e) {
                throw new IllegalStateException("MCPFORGE_ENCRYPTION_KEY must be base64-encoded", e);
            }
            if (key.length != SecretCipher.KEY_BYTES) {
                throw new IllegalStateException("MCPFORGE_ENCRYPTION_KEY must decode to exactly 32 bytes, got "
                        + key.length);
            }
            return new SecretCipher(key, 1);
        }
        if (!isDev(environment)) {
            throw new IllegalStateException("MCPFORGE_ENCRYPTION_KEY is required outside the dev profile "
                    + "(generate one with `openssl rand -base64 32`)");
        }
        log.warn("************************************************************************************");
        log.warn("MCPFORGE_ENCRYPTION_KEY is not set: using a FIXED, PUBLICLY KNOWN development key.");
        log.warn("Credentials stored now are NOT protected. Never use this configuration in production.");
        log.warn("************************************************************************************");
        return new SecretCipher(Hashing.sha256(DEV_KEY_SEED.getBytes(StandardCharsets.UTF_8)), 0);
    }

    @Bean
    JwtSigningKey jwtSigningKey(McpforgeProperties properties, Environment environment) {
        String configured = properties.security().jwtSecret();
        if (configured != null && !configured.isBlank()) {
            byte[] secret = configured.getBytes(StandardCharsets.UTF_8);
            if (secret.length < MIN_JWT_SECRET_BYTES) {
                throw new IllegalStateException("MCPFORGE_JWT_SECRET must be at least 32 bytes long");
            }
            return new JwtSigningKey(secret);
        }
        if (!isDev(environment)) {
            throw new IllegalStateException("MCPFORGE_JWT_SECRET is required outside the dev profile "
                    + "(at least 32 random bytes, e.g. `openssl rand -base64 48`)");
        }
        log.warn("MCPFORGE_JWT_SECRET is not set: generated a random signing secret for this process. "
                + "Sessions will not survive a restart and cannot be shared between instances.");
        return new JwtSigningKey(RandomTokens.bytes(48));
    }

    private static boolean isDev(Environment environment) {
        return environment.acceptsProfiles(Profiles.of("dev"));
    }

    /** Raw HMAC key material for HS256 access tokens. */
    public record JwtSigningKey(byte[] secret) {
    }
}
