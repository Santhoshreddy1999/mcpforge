package dev.mcpforge.common.net;

import dev.mcpforge.common.errors.ApiException;
import dev.mcpforge.common.errors.ErrorCodes;
import java.net.IDN;
import java.net.Inet4Address;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.UnknownHostException;
import java.util.Locale;

/**
 * Validates URLs the backend fetches or forwards to the generator/runtime. Only http(s) URLs
 * without embedded credentials are accepted, and every address the host resolves to must be a
 * public unicast address unless private networks are explicitly allowed
 * ({@code MCPFORGE_ALLOW_PRIVATE_NETWORKS=true}).
 */
public class SsrfGuard {

    @FunctionalInterface
    public interface HostResolver {
        InetAddress[] resolve(String host) throws UnknownHostException;
    }

    private final boolean allowPrivateNetworks;
    private final HostResolver resolver;

    public SsrfGuard(boolean allowPrivateNetworks, HostResolver resolver) {
        this.allowPrivateNetworks = allowPrivateNetworks;
        this.resolver = resolver;
    }

    public SsrfGuard(boolean allowPrivateNetworks) {
        this(allowPrivateNetworks, InetAddress::getAllByName);
    }

    public boolean allowPrivateNetworks() {
        return allowPrivateNetworks;
    }

    /** Returns the parsed URI or throws a 422 {@code url_not_allowed} problem. */
    public URI check(String url) {
        if (url == null || url.isBlank()) {
            throw rejected("URL is required");
        }
        URI uri;
        try {
            uri = new URI(url.trim());
        } catch (URISyntaxException e) {
            throw rejected("URL is malformed");
        }
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        if (!scheme.equals("http") && !scheme.equals("https")) {
            throw rejected("Only http and https URLs are allowed");
        }
        if (uri.getRawUserInfo() != null) {
            throw rejected("URLs must not embed credentials");
        }
        String host = uri.getHost();
        if (host == null || host.isBlank()) {
            throw rejected("URL has no host");
        }
        if (allowPrivateNetworks) {
            return uri;
        }
        String asciiHost = toAsciiHost(host);
        InetAddress[] addresses;
        try {
            addresses = resolver.resolve(asciiHost);
        } catch (UnknownHostException e) {
            throw rejected("Host '" + host + "' could not be resolved");
        }
        if (addresses == null || addresses.length == 0) {
            throw rejected("Host '" + host + "' could not be resolved");
        }
        for (InetAddress address : addresses) {
            if (!isPublic(address)) {
                throw rejected("Host '" + host + "' resolves to a private, loopback, link-local or reserved address; "
                        + "set MCPFORGE_ALLOW_PRIVATE_NETWORKS=true to allow it");
            }
        }
        return uri;
    }

    private static String toAsciiHost(String host) {
        String stripped = host.startsWith("[") && host.endsWith("]") ? host.substring(1, host.length() - 1) : host;
        try {
            return IDN.toASCII(stripped);
        } catch (IllegalArgumentException e) {
            throw rejected("Host name is invalid");
        }
    }

    public static boolean isPublic(InetAddress address) {
        if (address.isAnyLocalAddress() || address.isLoopbackAddress() || address.isLinkLocalAddress()
                || address.isSiteLocalAddress() || address.isMulticastAddress()) {
            return false;
        }
        if (address instanceof Inet4Address v4) {
            return isPublicV4(v4.getAddress());
        }
        if (address instanceof Inet6Address v6) {
            return isPublicV6(v6.getAddress());
        }
        return false;
    }

    private static boolean isPublicV4(byte[] a) {
        int b0 = a[0] & 0xFF;
        int b1 = a[1] & 0xFF;
        int b2 = a[2] & 0xFF;
        if (b0 == 0 || b0 == 10 || b0 == 127) {
            return false;
        }
        if (b0 == 100 && b1 >= 64 && b1 <= 127) {
            return false; // 100.64.0.0/10 carrier-grade NAT (also Alibaba metadata 100.100.100.200)
        }
        if (b0 == 169 && b1 == 254) {
            return false; // link-local incl. cloud metadata 169.254.169.254
        }
        if (b0 == 172 && b1 >= 16 && b1 <= 31) {
            return false;
        }
        if (b0 == 192 && b1 == 168) {
            return false;
        }
        if (b0 == 192 && b1 == 0 && (b2 == 0 || b2 == 2)) {
            return false; // 192.0.0.0/24 IETF, 192.0.2.0/24 TEST-NET-1
        }
        if (b0 == 198 && (b1 == 18 || b1 == 19)) {
            return false; // benchmarking
        }
        if (b0 == 198 && b1 == 51 && b2 == 100) {
            return false;
        }
        if (b0 == 203 && b1 == 0 && b2 == 113) {
            return false;
        }
        return b0 < 224; // multicast and 240.0.0.0/4 reserved, incl. broadcast
    }

    private static boolean isPublicV6(byte[] a) {
        int first = a[0] & 0xFF;
        if ((first & 0xFE) == 0xFC) {
            return false; // fc00::/7 unique local (incl. fd00::/8, e.g. fd00:ec2::254)
        }
        if (first == 0xFE && (a[1] & 0xC0) == 0x80) {
            return false; // fe80::/10 link-local
        }
        if (first == 0xFE && (a[1] & 0xC0) == 0xC0) {
            return false; // fec0::/10 deprecated site-local
        }
        if (first == 0xFF) {
            return false;
        }
        if (isZero(a, 0, 10) && (a[10] & 0xFF) == 0xFF && (a[11] & 0xFF) == 0xFF) {
            return isPublicV4(new byte[] {a[12], a[13], a[14], a[15]}); // ::ffff:a.b.c.d mapped
        }
        if (isZero(a, 0, 12)) {
            return false; // ::, ::1 and deprecated IPv4-compatible addresses
        }
        if ((a[0] & 0xFF) == 0x00 && (a[1] & 0xFF) == 0x64 && (a[2] & 0xFF) == 0xFF && (a[3] & 0xFF) == 0x9B) {
            return isPublicV4(new byte[] {a[12], a[13], a[14], a[15]}); // 64:ff9b::/96 NAT64
        }
        if ((a[0] & 0xFF) == 0x20 && (a[1] & 0xFF) == 0x02) {
            return isPublicV4(new byte[] {a[2], a[3], a[4], a[5]}); // 2002::/16 6to4
        }
        if ((a[0] & 0xFF) == 0x20 && (a[1] & 0xFF) == 0x01 && a[2] == 0 && a[3] == 0) {
            return false; // 2001::/32 Teredo
        }
        if ((a[0] & 0xFF) == 0x20 && (a[1] & 0xFF) == 0x01 && (a[2] & 0xFF) == 0x0D && (a[3] & 0xFF) == 0xB8) {
            return false; // 2001:db8::/32 documentation
        }
        return true;
    }

    private static boolean isZero(byte[] a, int from, int to) {
        for (int i = from; i < to; i++) {
            if (a[i] != 0) {
                return false;
            }
        }
        return true;
    }

    private static ApiException rejected(String detail) {
        return ApiException.unprocessable(ErrorCodes.URL_NOT_ALLOWED, detail);
    }
}
