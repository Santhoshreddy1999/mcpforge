package dev.mcpforge.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import dev.mcpforge.audit.AuditRecord;
import dev.mcpforge.audit.AuditService;
import dev.mcpforge.common.crypto.Hashing;
import dev.mcpforge.common.errors.ApiException;
import dev.mcpforge.common.security.ClientInfo;
import dev.mcpforge.config.McpforgeProperties;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.HttpStatus;
import org.springframework.test.util.ReflectionTestUtils;

class RefreshTokenServiceTest {

    private static final Instant NOW = Instant.parse("2026-11-27T10:00:00Z");
    private static final Duration TTL = Duration.ofDays(14);
    private static final ClientInfo CLIENT = new ClientInfo("10.0.0.1", "junit");

    private final RefreshTokenRepository tokens = mock(RefreshTokenRepository.class);
    private final AuditService audit = mock(AuditService.class);
    private RefreshTokenService service;

    @BeforeEach
    void setUp() {
        McpforgeProperties properties = mock(McpforgeProperties.class);
        when(properties.security()).thenReturn(new McpforgeProperties.Security("secret", "key", 4,
                Duration.ofMinutes(15), TTL, 5, Duration.ofMinutes(15)));
        when(tokens.save(any(RefreshToken.class))).thenAnswer(invocation -> {
            RefreshToken token = invocation.getArgument(0);
            ReflectionTestUtils.setField(token, "id", UUID.randomUUID());
            return token;
        });
        service = new RefreshTokenService(tokens, audit, properties, Clock.fixed(NOW, ZoneOffset.UTC));
    }

    @Test
    void issuedTokensAreRandomAndStoredOnlyAsAHash() {
        UUID user = UUID.randomUUID();
        RefreshTokenService.Issued first = service.issue(user, null, CLIENT);
        RefreshTokenService.Issued second = service.issue(user, null, CLIENT);

        assertThat(first.token()).hasSize(43).isNotEqualTo(second.token());
        ArgumentCaptor<RefreshToken> saved = ArgumentCaptor.forClass(RefreshToken.class);
        verify(tokens, times(2)).save(saved.capture());
        RefreshToken stored = saved.getAllValues().get(0);
        assertThat(ReflectionTestUtils.getField(stored, "tokenHash")).isEqualTo(Hashing.sha256Hex(first.token()));
        assertThat(stored.getExpiresAt()).isEqualTo(NOW.plus(TTL));
        assertThat(stored.getFamilyId()).as("a login starts a new family")
                .isNotEqualTo(saved.getAllValues().get(1).getFamilyId());
    }

    @Test
    void rotationRevokesThePresentedTokenAndContinuesTheFamily() {
        UUID user = UUID.randomUUID();
        UUID family = UUID.randomUUID();
        RefreshToken current = stored(user, family, NOW.plusSeconds(60));
        when(tokens.findByTokenHashForUpdate(Hashing.sha256Hex("raw-current"))).thenReturn(Optional.of(current));

        RefreshTokenService.Rotation rotation = service.rotate("raw-current", CLIENT);

        assertThat(rotation.userId()).isEqualTo(user);
        assertThat(rotation.next().token()).isNotEqualTo("raw-current");
        assertThat(current.getRevokedAt()).isEqualTo(NOW);
        assertThat(current.getReplacedBy()).isEqualTo(rotation.next().id());
        ArgumentCaptor<RefreshToken> saved = ArgumentCaptor.forClass(RefreshToken.class);
        verify(tokens).save(saved.capture());
        assertThat(saved.getValue().getFamilyId()).isEqualTo(family);
        verify(tokens, never()).revokeFamily(any(), any());
    }

    @Test
    void reusingARotatedTokenRevokesTheWholeFamily() {
        UUID user = UUID.randomUUID();
        UUID family = UUID.randomUUID();
        RefreshToken rotated = stored(user, family, NOW.plusSeconds(60));
        rotated.setRevokedAt(NOW.minusSeconds(5));
        rotated.setReplacedBy(UUID.randomUUID());
        when(tokens.findByTokenHashForUpdate(Hashing.sha256Hex("stolen"))).thenReturn(Optional.of(rotated));
        when(tokens.revokeFamily(family, NOW)).thenReturn(2);

        assertThatThrownBy(() -> service.rotate("stolen", CLIENT))
                .isInstanceOfSatisfying(ApiException.class, e -> {
                    assertThat(e.status()).isEqualTo(HttpStatus.UNAUTHORIZED);
                    assertThat(e.code()).isEqualTo("token_reused");
                });

        verify(tokens).revokeFamily(family, NOW);
        verify(tokens, never()).save(any());
        ArgumentCaptor<AuditRecord> record = ArgumentCaptor.forClass(AuditRecord.class);
        verify(audit).record(record.capture());
        assertThat(record.getValue()).extracting("action", "outcome", "actorId")
                .containsExactly("auth.token_reuse", AuditRecord.Outcome.DENIED, user);
    }

    @Test
    void loggedOutTokensAreRejectedWithoutReuseHandling() {
        RefreshToken revoked = stored(UUID.randomUUID(), UUID.randomUUID(), NOW.plusSeconds(60));
        revoked.setRevokedAt(NOW.minusSeconds(5));
        when(tokens.findByTokenHashForUpdate(anyString())).thenReturn(Optional.of(revoked));

        assertThatThrownBy(() -> service.rotate("logged-out", CLIENT))
                .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.code()).isEqualTo("unauthorized"));
        verify(tokens, never()).revokeFamily(any(), any());
        verify(audit, never()).record(any());
    }

    @Test
    void expiredAndUnknownTokensAreRejected() {
        RefreshToken expired = stored(UUID.randomUUID(), UUID.randomUUID(), NOW);
        when(tokens.findByTokenHashForUpdate(Hashing.sha256Hex("expired"))).thenReturn(Optional.of(expired));
        when(tokens.findByTokenHashForUpdate(Hashing.sha256Hex("unknown"))).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.rotate("expired", CLIENT))
                .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.code()).isEqualTo("unauthorized"));
        assertThatThrownBy(() -> service.rotate("unknown", CLIENT))
                .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.code()).isEqualTo("unauthorized"));
        assertThat(expired.getRevokedAt()).isNull();
        verify(tokens, never()).save(any());
    }

    private static RefreshToken stored(UUID user, UUID family, Instant expiresAt) {
        RefreshToken token = new RefreshToken(user, "hash", family, expiresAt, "junit", "10.0.0.1");
        ReflectionTestUtils.setField(token, "id", UUID.randomUUID());
        return token;
    }
}
