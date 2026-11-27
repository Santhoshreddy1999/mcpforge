package dev.mcpforge.common.ratelimit;

import dev.mcpforge.common.errors.ApiException;
import dev.mcpforge.common.errors.ErrorCodes;
import dev.mcpforge.common.errors.ProblemRenderer;
import dev.mcpforge.common.security.AuthPrincipal;
import dev.mcpforge.common.security.CurrentPrincipal;
import dev.mcpforge.common.web.ApiPaths;
import dev.mcpforge.config.McpforgeProperties;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.time.Duration;
import org.springframework.http.HttpStatus;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Applies the documented limits after authentication: per IP for login/registration, per user
 * or API key for {@code /ai/**} and for the API as a whole (per IP for anonymous callers).
 */
public class RateLimitFilter extends OncePerRequestFilter {

    private static final Duration MINUTE = Duration.ofMinutes(1);
    private static final String AUTH_LOGIN = ApiPaths.BASE + "/auth/login";
    private static final String AUTH_REGISTER = ApiPaths.BASE + "/auth/register";
    private static final String AI_PREFIX = ApiPaths.BASE + "/ai/";

    private final RateLimiter limiter;
    private final McpforgeProperties.RateLimit config;
    private final ProblemRenderer renderer;

    public RateLimitFilter(RateLimiter limiter, McpforgeProperties.RateLimit config, ProblemRenderer renderer) {
        this.limiter = limiter;
        this.config = config;
        this.renderer = renderer;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        return !config.enabled() || !path(request).startsWith(ApiPaths.BASE + "/");
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        String path = path(request);
        String ip = request.getRemoteAddr();
        String caller = CurrentPrincipal.optional().map(AuthPrincipal::key).orElse("ip:" + ip);

        if ("POST".equalsIgnoreCase(request.getMethod()) && (path.equals(AUTH_LOGIN) || path.equals(AUTH_REGISTER))) {
            if (reject(request, response, limiter.hit("auth:" + ip, config.authPerMinute(), MINUTE))) {
                return;
            }
        }
        if (path.startsWith(AI_PREFIX)) {
            if (reject(request, response, limiter.hit("ai:" + caller, config.aiPerMinute(), MINUTE))) {
                return;
            }
        }
        RateLimiter.Decision general = limiter.hit("api:" + caller, config.generalPerMinute(), MINUTE);
        if (reject(request, response, general)) {
            return;
        }
        response.setHeader("X-RateLimit-Limit", Integer.toString(general.limit()));
        response.setHeader("X-RateLimit-Remaining", Long.toString(general.remaining()));
        chain.doFilter(request, response);
    }

    private boolean reject(HttpServletRequest request, HttpServletResponse response, RateLimiter.Decision decision)
            throws IOException {
        if (decision.allowed()) {
            return false;
        }
        renderer.write(request, response, new ApiException(HttpStatus.TOO_MANY_REQUESTS, ErrorCodes.RATE_LIMITED,
                "Rate limit of " + decision.limit() + " requests per minute exceeded; retry in "
                        + decision.retryAfterSeconds() + "s")
                .withHeader("Retry-After", Long.toString(decision.retryAfterSeconds()))
                .withHeader("X-RateLimit-Limit", Integer.toString(decision.limit()))
                .withHeader("X-RateLimit-Remaining", "0"));
        return true;
    }

    private static String path(HttpServletRequest request) {
        String uri = request.getRequestURI();
        String context = request.getContextPath();
        return context != null && !context.isEmpty() && uri.startsWith(context) ? uri.substring(context.length()) : uri;
    }
}
