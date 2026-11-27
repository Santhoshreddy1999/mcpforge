package dev.mcpforge.common.security;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

/**
 * Client address and user agent of the current request. The remote address already reflects
 * {@code X-Forwarded-For} when the immediate peer is a trusted internal proxy
 * ({@code server.forward-headers-strategy=native}); the header is never trusted directly.
 */
public record ClientInfo(String ipAddress, String userAgent) {

    private static final ClientInfo NONE = new ClientInfo(null, null);

    public static ClientInfo from(HttpServletRequest request) {
        String ua = request.getHeader("User-Agent");
        if (ua != null && ua.length() > 300) {
            ua = ua.substring(0, 300);
        }
        return new ClientInfo(request.getRemoteAddr(), ua);
    }

    public static ClientInfo current() {
        if (RequestContextHolder.getRequestAttributes() instanceof ServletRequestAttributes attrs) {
            return from(attrs.getRequest());
        }
        return NONE;
    }
}
