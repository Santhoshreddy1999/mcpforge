package dev.mcpforge.common.net;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.mcpforge.common.errors.ApiException;
import dev.mcpforge.common.errors.ErrorCodes;
import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class SsrfGuardTest {

    private static final Map<String, String> DNS = Map.of(
            "api.example.com", "93.184.216.34",
            "rebind.example.com", "127.0.0.1",
            "metadata.example.com", "169.254.169.254");

    private static InetAddress[] resolve(String host) throws UnknownHostException {
        if (DNS.containsKey(host)) {
            return new InetAddress[] {InetAddress.getByName(DNS.get(host))};
        }
        if (host.matches("[0-9.]+") || host.contains(":")) {
            return new InetAddress[] {InetAddress.getByName(host)};
        }
        throw new UnknownHostException(host);
    }

    private final SsrfGuard guard = new SsrfGuard(false, SsrfGuardTest::resolve);

    @Test
    void allowsPublicHttpAndHttpsUrls() {
        assertThat(guard.check("https://api.example.com/v1/items?x=1").getHost()).isEqualTo("api.example.com");
        assertThat(guard.check("http://93.184.216.34:8080/").getPort()).isEqualTo(8080);
        assertThat(guard.check("https://[2606:2800:220:1:248:1893:25c8:1946]/").getHost()).startsWith("[2606");
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "http://127.0.0.1/", "http://10.1.2.3/", "http://172.16.0.1/", "http://192.168.1.1/",
            "http://169.254.169.254/latest/meta-data", "http://100.100.100.200/", "http://0.0.0.0/",
            "http://[::1]/", "http://[fd00:ec2::254]/", "http://[fe80::1]/", "http://[::ffff:127.0.0.1]/",
            "http://224.0.0.1/", "http://rebind.example.com/", "http://metadata.example.com/"})
    void rejectsPrivateLoopbackLinkLocalAndReservedTargets(String url) {
        assertRejected(url);
    }

    @ParameterizedTest
    @ValueSource(strings = {"ftp://api.example.com/", "file:///etc/passwd", "gopher://api.example.com",
            "https://user:pw@api.example.com/", "https:///nohost", "not a url", "",
            "https://unknown.invalid/"})
    void rejectsUnsupportedOrMalformedUrls(String url) {
        assertRejected(url);
    }

    @Test
    void privateNetworksCanBeAllowedExplicitly() {
        SsrfGuard permissive = new SsrfGuard(true, host -> {
            throw new AssertionError("no DNS lookup expected");
        });
        assertThat(permissive.check("http://127.0.0.1:5432/").getPort()).isEqualTo(5432);
        assertThatThrownBy(() -> permissive.check("ftp://127.0.0.1/")).isInstanceOf(ApiException.class);
    }

    private void assertRejected(String url) {
        assertThatThrownBy(() -> guard.check(url))
                .isInstanceOfSatisfying(ApiException.class, e -> {
                    assertThat(e.code()).isEqualTo(ErrorCodes.URL_NOT_ALLOWED);
                    assertThat(e.status().value()).isEqualTo(422);
                });
    }
}
