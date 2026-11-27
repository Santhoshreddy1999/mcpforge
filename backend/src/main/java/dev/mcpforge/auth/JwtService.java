package dev.mcpforge.auth;

import dev.mcpforge.common.errors.ApiException;
import dev.mcpforge.config.CryptoConfig.JwtSigningKey;
import dev.mcpforge.config.McpforgeProperties;
import io.jsonwebtoken.Claims;
import io.jsonwebtoken.ExpiredJwtException;
import io.jsonwebtoken.JwtException;
import io.jsonwebtoken.Jwts;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Date;
import java.util.UUID;
import javax.crypto.SecretKey;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/** HS256 access tokens: {@code iss=mcpforge}, {@code sub=userId}, 15 minute lifetime by default. */
@Service
public class JwtService {

    public static final String ISSUER = "mcpforge";

    private final SecretKey key;
    private final Duration ttl;
    private final Clock clock;

    @Autowired
    public JwtService(JwtSigningKey signingKey, McpforgeProperties properties, Clock clock) {
        this(signingKey.secret(), properties.security().accessTokenTtl(), clock);
    }

    JwtService(byte[] secret, Duration ttl, Clock clock) {
        this.key = new SecretKeySpec(secret, "HmacSHA256");
        this.ttl = ttl;
        this.clock = clock;
    }

    public record AccessToken(String token, long expiresInSeconds) {
    }

    public AccessToken issue(UUID userId) {
        Instant now = clock.instant();
        String token = Jwts.builder()
                .issuer(ISSUER)
                .subject(userId.toString())
                .id(UUID.randomUUID().toString())
                .issuedAt(Date.from(now))
                .expiration(Date.from(now.plus(ttl)))
                .signWith(key, Jwts.SIG.HS256)
                .compact();
        return new AccessToken(token, ttl.toSeconds());
    }

    /** Returns the subject user id or throws 401. */
    public UUID verify(String token) {
        try {
            Claims claims = Jwts.parser()
                    .verifyWith(key)
                    .requireIssuer(ISSUER)
                    .clock(() -> Date.from(clock.instant()))
                    .clockSkewSeconds(30)
                    .build()
                    .parseSignedClaims(token)
                    .getPayload();
            return UUID.fromString(claims.getSubject());
        } catch (ExpiredJwtException e) {
            throw ApiException.unauthorized("Access token expired");
        } catch (JwtException | IllegalArgumentException e) {
            throw ApiException.unauthorized("Invalid access token");
        }
    }
}
