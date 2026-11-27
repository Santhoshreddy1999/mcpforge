package dev.mcpforge.apikey;

import dev.mcpforge.audit.AuditRecord;
import dev.mcpforge.audit.AuditService;
import dev.mcpforge.common.crypto.Hashing;
import dev.mcpforge.common.crypto.RandomTokens;
import dev.mcpforge.common.errors.ApiException;
import dev.mcpforge.common.security.ApiKeyScopes;
import dev.mcpforge.common.security.CurrentPrincipal;
import dev.mcpforge.org.OrgAccessService;
import dev.mcpforge.org.OrgRole;
import dev.mcpforge.project.ProjectAccess;
import dev.mcpforge.project.ProjectAccessService;
import dev.mcpforge.project.ProjectRole;
import dev.mcpforge.user.UserRef;
import dev.mcpforge.user.UserRefResolver;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ApiKeyService {

    /** A freshly minted key; {@code rawKey} is shown exactly once and never stored. */
    public record MintedKey(ApiKey entity, String rawKey) {
    }

    private final ApiKeyRepository keys;
    private final ProjectAccessService projectAccess;
    private final OrgAccessService orgAccess;
    private final UserRefResolver userRefs;
    private final AuditService audit;
    private final Clock clock;

    public ApiKeyService(ApiKeyRepository keys, ProjectAccessService projectAccess, OrgAccessService orgAccess,
                         UserRefResolver userRefs, AuditService audit, Clock clock) {
        this.keys = keys;
        this.projectAccess = projectAccess;
        this.orgAccess = orgAccess;
        this.userRefs = userRefs;
        this.audit = audit;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public List<ApiKeyDto> listForProject(UUID projectId) {
        projectAccess.requireInteractive(projectId, ProjectRole.ADMIN);
        return toDtos(keys.findByProjectIdOrderByCreatedAtDesc(projectId));
    }

    @Transactional
    public ApiKeyDto createForProject(UUID projectId, CreateApiKeyRequest request) {
        ProjectAccess access = projectAccess.requireInteractive(projectId, ProjectRole.ADMIN);
        MintedKey minted = mint(access.organizationId(), projectId, request.name().trim(),
                normalizeScopes(request.scopes()), expiry(request.expiresInDays()), false,
                access.principal().userId());
        audit.record(AuditRecord.of("apikey.create").project(access.organizationId(), projectId)
                .target("api_key", minted.entity().getId())
                .meta("name", minted.entity().getName()).meta("prefix", minted.entity().getPrefix())
                .meta("scopes", minted.entity().getScopes()));
        return ApiKeyDto.of(minted.entity(), userRefs.resolve(minted.entity().getCreatedBy()), minted.rawKey());
    }

    @Transactional
    public void revokeForProject(UUID projectId, UUID keyId) {
        ProjectAccess access = projectAccess.requireInteractive(projectId, ProjectRole.ADMIN);
        ApiKey key = keys.findById(keyId).filter(k -> projectId.equals(k.getProjectId()))
                .orElseThrow(() -> ApiException.notFound("API key"));
        revoke(key);
        audit.record(AuditRecord.of("apikey.revoke").project(access.organizationId(), projectId)
                .target("api_key", key.getId()).meta("name", key.getName()).meta("prefix", key.getPrefix()));
    }

    @Transactional(readOnly = true)
    public List<ApiKeyDto> listForOrganization(UUID organizationId) {
        orgAccess.requireRole(organizationId, OrgRole.ADMIN);
        return toDtos(keys.findByOrganizationIdAndSystemManagedFalseOrderByCreatedAtDesc(organizationId).stream()
                .filter(k -> k.getProjectId() == null).toList());
    }

    @Transactional
    public ApiKeyDto createForOrganization(UUID organizationId, CreateApiKeyRequest request) {
        orgAccess.requireRole(organizationId, OrgRole.ADMIN);
        MintedKey minted = mint(organizationId, null, request.name().trim(), normalizeScopes(request.scopes()),
                expiry(request.expiresInDays()), false, CurrentPrincipal.requireUser().userId());
        audit.record(AuditRecord.of("apikey.create").organization(organizationId)
                .target("api_key", minted.entity().getId())
                .meta("name", minted.entity().getName()).meta("prefix", minted.entity().getPrefix())
                .meta("scopes", minted.entity().getScopes()));
        return ApiKeyDto.of(minted.entity(), userRefs.resolve(minted.entity().getCreatedBy()), minted.rawKey());
    }

    @Transactional
    public void revokeForOrganization(UUID organizationId, UUID keyId) {
        orgAccess.requireRole(organizationId, OrgRole.ADMIN);
        ApiKey key = keys.findById(keyId)
                .filter(k -> organizationId.equals(k.getOrganizationId()) && k.getProjectId() == null)
                .orElseThrow(() -> ApiException.notFound("API key"));
        revoke(key);
        audit.record(AuditRecord.of("apikey.revoke").organization(organizationId)
                .target("api_key", key.getId()).meta("name", key.getName()).meta("prefix", key.getPrefix()));
    }

    /**
     * Issues the system-managed ingest key a sandbox server uses for telemetry. Previous keys of
     * the same purpose (project and environment) are revoked because their raw value is unknown.
     */
    @Transactional
    public String issueTelemetryKey(UUID organizationId, UUID projectId, String environment) {
        String name = "telemetry:" + environment;
        Instant now = clock.instant();
        keys.findByProjectIdAndSystemManagedTrueAndRevokedAtIsNull(projectId).stream()
                .filter(k -> name.equals(k.getName()))
                .forEach(k -> k.setRevokedAt(now));
        return mint(organizationId, projectId, name, List.of(ApiKeyScopes.INGEST), null, true, null).rawKey();
    }

    @Transactional
    public void revokeTelemetryKey(UUID projectId, String environment) {
        String name = "telemetry:" + environment;
        Instant now = clock.instant();
        keys.findByProjectIdAndSystemManagedTrueAndRevokedAtIsNull(projectId).stream()
                .filter(k -> name.equals(k.getName()))
                .forEach(k -> k.setRevokedAt(now));
    }

    MintedKey mint(UUID organizationId, UUID projectId, String name, List<String> scopes, Instant expiresAt,
                   boolean systemManaged, UUID createdBy) {
        String prefix;
        do {
            prefix = "mcpf_" + RandomTokens.alphanumeric(8);
        } while (keys.existsByPrefix(prefix));
        String raw = prefix + "_" + RandomTokens.alphanumeric(32);
        ApiKey key = keys.save(new ApiKey(organizationId, projectId, name, prefix, Hashing.sha256Hex(raw), scopes,
                systemManaged, expiresAt, createdBy));
        return new MintedKey(key, raw);
    }

    private void revoke(ApiKey key) {
        if (key.getRevokedAt() == null) {
            key.setRevokedAt(clock.instant());
        }
    }

    private Instant expiry(Integer days) {
        return days == null ? null : clock.instant().plus(Duration.ofDays(days));
    }

    static List<String> normalizeScopes(List<String> scopes) {
        LinkedHashSet<String> normalized = new LinkedHashSet<>();
        for (String scope : scopes) {
            String s = scope.trim();
            if (!ApiKeyScopes.VALID.contains(s)) {
                throw ApiException.validation("scopes", "Unknown scope '" + s + "'; allowed: "
                        + String.join(", ", ApiKeyScopes.ORDERED));
            }
            normalized.add(s);
        }
        return ApiKeyScopes.ORDERED.stream().filter(normalized::contains).toList();
    }

    private List<ApiKeyDto> toDtos(List<ApiKey> list) {
        Map<UUID, UserRef> refs = userRefs.resolve(list.stream().map(ApiKey::getCreatedBy).toList());
        return list.stream().map(k -> ApiKeyDto.of(k, refs.get(k.getCreatedBy()), null)).toList();
    }
}
