package dev.mcpforge.credential;

import dev.mcpforge.audit.AuditRecord;
import dev.mcpforge.audit.AuditService;
import dev.mcpforge.common.crypto.EncryptedValue;
import dev.mcpforge.common.crypto.Hashing;
import dev.mcpforge.common.crypto.SecretCipher;
import dev.mcpforge.common.errors.ApiException;
import dev.mcpforge.common.errors.FieldErrorDto;
import dev.mcpforge.common.security.CurrentPrincipal;
import dev.mcpforge.credential.CredentialDtos.CreateCredentialRequest;
import dev.mcpforge.credential.CredentialDtos.CredentialDto;
import dev.mcpforge.credential.CredentialDtos.UpdateCredentialRequest;
import dev.mcpforge.project.ProjectAccess;
import dev.mcpforge.project.ProjectAccessService;
import dev.mcpforge.project.ProjectRole;
import java.time.Clock;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Write-only credential storage: values are encrypted with AES-256-GCM and never returned or
 * logged; responses expose only a fingerprint (first 8 hex of SHA-256) and, for values of at
 * least 12 characters, the last 4 characters.
 */
@Service
public class CredentialService {

    static final int LAST4_MIN_LENGTH = 12;

    private final CredentialRepository credentials;
    private final ProjectAccessService access;
    private final SecretCipher cipher;
    private final AuditService audit;
    private final Clock clock;

    public CredentialService(CredentialRepository credentials, ProjectAccessService access, SecretCipher cipher,
                             AuditService audit, Clock clock) {
        this.credentials = credentials;
        this.access = access;
        this.cipher = cipher;
        this.audit = audit;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public List<CredentialDto> list(UUID projectId) {
        access.require(projectId, ProjectRole.VIEWER);
        return credentials.findByProjectIdOrderByEnvVarAscEnvironmentAsc(projectId).stream()
                .map(CredentialDto::of).toList();
    }

    @Transactional
    public CredentialDto create(UUID projectId, CreateCredentialRequest request) {
        ProjectAccess pa = access.require(projectId, ProjectRole.EDITOR);
        requireExactlyOne(request.value(), request.externalRef());
        if (credentials.findScoped(projectId, request.envVar(), request.environment()).isPresent()) {
            throw ApiException.conflict("A credential for " + request.envVar() + " already exists in this scope; "
                    + "rotate it instead");
        }
        Credential credential = new Credential(pa.organizationId(), projectId, request.environment(),
                request.name().trim(), request.envVar(), CurrentPrincipal.userIdOrNull());
        store(credential, request.value(), request.externalRef());
        credentials.save(credential);
        audit.record(AuditRecord.of("credential.create").project(pa.organizationId(), projectId)
                .target("credential", credential.getId())
                .meta("envVar", credential.getEnvVar())
                .meta("environment", credential.getEnvironment())
                .meta("provider", credential.getProvider().name()));
        return CredentialDto.of(credential);
    }

    @Transactional
    public CredentialDto update(UUID projectId, UUID credentialId, UpdateCredentialRequest request) {
        ProjectAccess pa = access.require(projectId, ProjectRole.EDITOR);
        Credential credential = credentials.findByIdAndProjectId(credentialId, projectId)
                .orElseThrow(() -> ApiException.notFound("Credential"));
        boolean rotate = request.value() != null || request.externalRef() != null;
        if (rotate) {
            requireExactlyOne(request.value(), request.externalRef());
            store(credential, request.value(), request.externalRef());
            credential.setRotatedAt(clock.instant());
        }
        if (request.name() != null) {
            if (request.name().isBlank()) {
                throw ApiException.validation("name", "must not be blank");
            }
            credential.setName(request.name().trim());
        }
        credential.touch();
        audit.record(AuditRecord.of(rotate ? "credential.rotate" : "credential.update")
                .project(pa.organizationId(), projectId)
                .target("credential", credential.getId())
                .meta("envVar", credential.getEnvVar())
                .meta("provider", credential.getProvider().name()));
        return CredentialDto.of(credential);
    }

    @Transactional
    public void delete(UUID projectId, UUID credentialId) {
        ProjectAccess pa = access.require(projectId, ProjectRole.EDITOR);
        Credential credential = credentials.findByIdAndProjectId(credentialId, projectId)
                .orElseThrow(() -> ApiException.notFound("Credential"));
        credentials.delete(credential);
        audit.record(AuditRecord.of("credential.delete").project(pa.organizationId(), projectId)
                .target("credential", credentialId)
                .meta("envVar", credential.getEnvVar()));
    }

    private void store(Credential credential, String value, String externalRef) {
        if (value != null) {
            EncryptedValue encrypted = cipher.encrypt(value);
            credential.storeEncrypted(encrypted.ciphertext(), encrypted.nonce(), encrypted.keyVersion(),
                    fingerprint(value), last4(value));
        } else {
            credential.storeExternal(externalRef.trim());
        }
    }

    public static String fingerprint(String value) {
        return Hashing.sha256Hex(value).substring(0, 8);
    }

    public static String last4(String value) {
        return value.length() >= LAST4_MIN_LENGTH ? value.substring(value.length() - 4) : null;
    }

    private static void requireExactlyOne(String value, String externalRef) {
        boolean hasValue = value != null && !value.isEmpty();
        boolean hasRef = externalRef != null && !externalRef.isBlank();
        if (hasValue == hasRef) {
            throw ApiException.validation("Exactly one of value or externalRef is required").withErrors(List.of(
                    new FieldErrorDto("value", "provide either value or externalRef"),
                    new FieldErrorDto("externalRef", "provide either value or externalRef")));
        }
    }
}
