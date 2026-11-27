package dev.mcpforge.auth;

import dev.mcpforge.audit.AuditRecord;
import dev.mcpforge.audit.AuditService;
import dev.mcpforge.common.crypto.Hashing;
import dev.mcpforge.common.crypto.RandomTokens;
import dev.mcpforge.common.errors.ApiException;
import dev.mcpforge.common.errors.ErrorCodes;
import dev.mcpforge.common.security.ClientInfo;
import dev.mcpforge.config.McpforgeProperties;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Opaque 256-bit refresh tokens with rotation. Every refresh revokes the presented token and
 * issues a successor in the same family. Presenting an already rotated token is treated as theft:
 * the whole family is revoked so that neither the attacker nor the victim can continue.
 */
@Service
public class RefreshTokenService {

    private static final Logger log = LoggerFactory.getLogger(RefreshTokenService.class);

    public record Issued(UUID id, String token) {
    }

    public record Rotation(UUID userId, Issued next) {
    }

    private final RefreshTokenRepository tokens;
    private final AuditService audit;
    private final Duration ttl;
    private final Clock clock;

    public RefreshTokenService(RefreshTokenRepository tokens, AuditService audit, McpforgeProperties properties,
                               Clock clock) {
        this.tokens = tokens;
        this.audit = audit;
        this.ttl = properties.security().refreshTokenTtl();
        this.clock = clock;
    }

    @Transactional
    public Issued issue(UUID userId, UUID familyId, ClientInfo client) {
        String raw = RandomTokens.base64Url(32);
        RefreshToken token = tokens.save(new RefreshToken(userId, Hashing.sha256Hex(raw),
                familyId == null ? UUID.randomUUID() : familyId, clock.instant().plus(ttl),
                client.userAgent(), client.ipAddress()));
        return new Issued(token.getId(), raw);
    }

    /** Rotates a token; reuse detection commits the family revocation even though 401 is thrown. */
    @Transactional(noRollbackFor = ApiException.class)
    public Rotation rotate(String raw, ClientInfo client) {
        RefreshToken token = tokens.findByTokenHashForUpdate(Hashing.sha256Hex(raw))
                .orElseThrow(() -> ApiException.unauthorized("Invalid refresh token"));
        Instant now = clock.instant();
        if (token.getRevokedAt() != null) {
            if (token.getReplacedBy() != null) {
                int revoked = tokens.revokeFamily(token.getFamilyId(), now);
                log.warn("Refresh token reuse detected for user {}; revoked {} token(s) of family {}",
                        token.getUserId(), revoked, token.getFamilyId());
                audit.record(AuditRecord.of("auth.token_reuse").outcome(AuditRecord.Outcome.DENIED)
                        .actor(AuditRecord.ActorType.USER, token.getUserId(), null)
                        .target("user", token.getUserId()).meta("revokedTokens", revoked));
                throw new ApiException(HttpStatus.UNAUTHORIZED, ErrorCodes.TOKEN_REUSED,
                        "Refresh token was already used; all sessions of this login have been revoked");
            }
            throw ApiException.unauthorized("Refresh token has been revoked");
        }
        if (!token.getExpiresAt().isAfter(now)) {
            throw ApiException.unauthorized("Refresh token has expired");
        }
        Issued next = issue(token.getUserId(), token.getFamilyId(), client);
        token.setRevokedAt(now);
        token.setReplacedBy(next.id());
        return new Rotation(token.getUserId(), next);
    }

    /** Logout: revokes the token's family. Unknown tokens are ignored. */
    @Transactional
    public UUID revokeFamilyOf(String raw) {
        return tokens.findByTokenHashForUpdate(Hashing.sha256Hex(raw)).map(token -> {
            tokens.revokeFamily(token.getFamilyId(), clock.instant());
            return token.getUserId();
        }).orElse(null);
    }

    @Transactional
    public void revokeAll(UUID userId) {
        tokens.revokeAllForUser(userId, clock.instant());
    }

    @Transactional
    public int purgeExpired(Instant cutoff) {
        return tokens.deleteExpiredBefore(cutoff);
    }
}
