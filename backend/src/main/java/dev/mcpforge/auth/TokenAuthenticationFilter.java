package dev.mcpforge.auth;

import dev.mcpforge.apikey.ApiKeyAuthenticator;
import dev.mcpforge.common.errors.ApiException;
import dev.mcpforge.common.errors.ProblemRenderer;
import dev.mcpforge.common.security.AuthPrincipal;
import dev.mcpforge.common.security.PrincipalAuthentication;
import dev.mcpforge.user.User;
import dev.mcpforge.user.UserRepository;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.UUID;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.util.matcher.RequestMatcher;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Authenticates {@code Authorization: Bearer <jwt|mcpf_ key>} and {@code X-API-Key}. Invalid
 * credentials on protected endpoints yield 401; on public endpoints (login, refresh, health) they
 * are ignored so that a stale token attached by a client does not block re-authentication.
 */
public class TokenAuthenticationFilter extends OncePerRequestFilter {

    private final JwtService jwt;
    private final ApiKeyAuthenticator apiKeys;
    private final UserRepository users;
    private final ProblemRenderer renderer;
    private final RequestMatcher publicEndpoints;

    public TokenAuthenticationFilter(JwtService jwt, ApiKeyAuthenticator apiKeys, UserRepository users,
                                     ProblemRenderer renderer, RequestMatcher publicEndpoints) {
        this.jwt = jwt;
        this.apiKeys = apiKeys;
        this.users = users;
        this.renderer = renderer;
        this.publicEndpoints = publicEndpoints;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        String apiKeyHeader = request.getHeader("X-API-Key");
        String authorization = request.getHeader("Authorization");
        if ((apiKeyHeader == null || apiKeyHeader.isBlank()) && (authorization == null || authorization.isBlank())) {
            chain.doFilter(request, response);
            return;
        }
        try {
            AuthPrincipal principal = authenticate(apiKeyHeader, authorization);
            if (principal != null) {
                SecurityContextHolder.getContext().setAuthentication(new PrincipalAuthentication(principal));
            }
        } catch (ApiException e) {
            if (!publicEndpoints.matches(request)) {
                renderer.write(request, response, e.withHeader("WWW-Authenticate", "Bearer"));
                return;
            }
        }
        chain.doFilter(request, response);
    }

    private AuthPrincipal authenticate(String apiKeyHeader, String authorization) {
        if (apiKeyHeader != null && !apiKeyHeader.isBlank()) {
            return apiKeys.authenticate(apiKeyHeader.trim());
        }
        if (!authorization.regionMatches(true, 0, "Bearer ", 0, 7)) {
            throw ApiException.unauthorized("Unsupported authorization scheme; use Bearer");
        }
        String token = authorization.substring(7).trim();
        if (ApiKeyAuthenticator.looksLikeApiKey(token)) {
            return apiKeys.authenticate(token);
        }
        UUID userId = jwt.verify(token);
        User user = users.findById(userId)
                .filter(u -> u.getStatus() == User.Status.ACTIVE)
                .orElseThrow(() -> ApiException.unauthorized("Account is not active"));
        return AuthPrincipal.user(user.getId(), user.getEmail());
    }
}
