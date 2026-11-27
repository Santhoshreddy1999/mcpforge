package dev.mcpforge.credential;

import dev.mcpforge.common.validation.Patterns;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.UUID;

/** Credential DTOs. Values are write-only: request records mask them in {@code toString}. */
public final class CredentialDtos {

    static final int MAX_VALUE_LENGTH = 16_384;

    private CredentialDtos() {
    }

    public record CredentialDto(UUID id, UUID projectId, String environment, String name, String envVar,
                                String provider, String externalRef, String fingerprint, String last4,
                                Instant createdAt, Instant updatedAt, Instant rotatedAt) {

        static CredentialDto of(Credential c) {
            return new CredentialDto(c.getId(), c.getProjectId(), c.getEnvironment(), c.getName(), c.getEnvVar(),
                    c.getProvider().name(), c.getExternalRef(), c.getFingerprint(), c.getLast4(), c.getCreatedAt(),
                    c.getUpdatedAt(), c.getRotatedAt());
        }
    }

    public record CreateCredentialRequest(
            @NotBlank @Size(max = 120) String name,
            @NotBlank @Pattern(regexp = Patterns.ENV_NAME, message = "must be an UPPER_SNAKE_CASE variable name")
            String envVar,
            @Size(max = MAX_VALUE_LENGTH) String value,
            @Size(max = 500) String externalRef,
            @Pattern(regexp = Patterns.ENVIRONMENT, message = "must be a lowercase environment name")
            String environment) {

        @Override
        public String toString() {
            return "CreateCredentialRequest[name=" + name + ", envVar=" + envVar + ", value="
                    + (value == null ? "null" : "[REDACTED]") + ", externalRef=" + externalRef + ", environment="
                    + environment + "]";
        }
    }

    public record UpdateCredentialRequest(
            @Size(max = 120) String name,
            @Size(max = MAX_VALUE_LENGTH) String value,
            @Size(max = 500) String externalRef) {

        @Override
        public String toString() {
            return "UpdateCredentialRequest[name=" + name + ", value=" + (value == null ? "null" : "[REDACTED]")
                    + ", externalRef=" + externalRef + "]";
        }
    }
}
