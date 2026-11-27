package dev.mcpforge.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.mcpforge.common.errors.ApiException;
import io.jsonwebtoken.Jwts;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Date;
import java.util.UUID;
import javax.crypto.spec.SecretKeySpec;
import org.junit.jupiter.api.Test;

class JwtServiceTest {

    private static final byte[] SECRET = "unit-test-secret-0123456789-abcdefghij".getBytes(StandardCharsets.UTF_8);
    private static final Instant NOW = Instant.parse("2026-11-27T10:00:00Z");

    private final JwtService jwt = new JwtService(SECRET, Duration.ofMinutes(15), Clock.fixed(NOW, ZoneOffset.UTC));

    @Test
    void issuesShortLivedTokensForTheUser() {
        UUID user = UUID.randomUUID();
        JwtService.AccessToken token = jwt.issue(user);

        assertThat(token.expiresInSeconds()).isEqualTo(900);
        assertThat(token.token().split("\\.")).hasSize(3);
        assertThat(jwt.verify(token.token())).isEqualTo(user);
    }

    @Test
    void rejectsExpiredTokens() {
        String token = jwt.issue(UUID.randomUUID()).token();
        JwtService later = new JwtService(SECRET, Duration.ofMinutes(15),
                Clock.fixed(NOW.plus(Duration.ofMinutes(16)), ZoneOffset.UTC));

        assertThatThrownBy(() -> later.verify(token))
                .isInstanceOfSatisfying(ApiException.class, e -> {
                    assertThat(e.status().value()).isEqualTo(401);
                    assertThat(e.detail()).isEqualTo("Access token expired");
                });
    }

    @Test
    void rejectsTokensSignedWithAnotherSecret() {
        JwtService other = new JwtService("another-secret-0123456789-abcdefghijkl".getBytes(StandardCharsets.UTF_8),
                Duration.ofMinutes(15), Clock.fixed(NOW, ZoneOffset.UTC));
        String token = other.issue(UUID.randomUUID()).token();

        assertThatThrownBy(() -> jwt.verify(token)).isInstanceOf(ApiException.class)
                .hasMessage("Invalid access token");
    }

    @Test
    void rejectsForeignIssuersAndGarbage() {
        String foreign = Jwts.builder().issuer("someone-else").subject(UUID.randomUUID().toString())
                .issuedAt(Date.from(NOW)).expiration(Date.from(NOW.plusSeconds(60)))
                .signWith(new SecretKeySpec(SECRET, "HmacSHA256"), Jwts.SIG.HS256).compact();

        assertThatThrownBy(() -> jwt.verify(foreign)).isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> jwt.verify("not.a.jwt")).isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> jwt.verify("")).isInstanceOf(ApiException.class);
    }

    @Test
    void rejectsUnsignedTokens() {
        String unsigned = Jwts.builder().issuer(JwtService.ISSUER).subject(UUID.randomUUID().toString())
                .expiration(Date.from(NOW.plusSeconds(60))).compact();

        assertThatThrownBy(() -> jwt.verify(unsigned)).isInstanceOf(ApiException.class);
    }
}
