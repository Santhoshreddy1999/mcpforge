package dev.mcpforge.common.security;

import dev.mcpforge.common.errors.ApiException;
import java.util.Optional;
import java.util.UUID;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;

public final class CurrentPrincipal {

    private CurrentPrincipal() {
    }

    public static Optional<AuthPrincipal> optional() {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth != null && auth.getPrincipal() instanceof AuthPrincipal principal) {
            return Optional.of(principal);
        }
        return Optional.empty();
    }

    public static AuthPrincipal require() {
        return optional().orElseThrow(() -> ApiException.unauthorized("Authentication required"));
    }

    /** The current interactive user; API keys are rejected. */
    public static AuthPrincipal requireUser() {
        AuthPrincipal principal = require();
        if (!principal.isUser()) {
            throw ApiException.interactiveSessionRequired();
        }
        return principal;
    }

    public static UUID userIdOrNull() {
        return optional().filter(AuthPrincipal::isUser).map(AuthPrincipal::userId).orElse(null);
    }
}
