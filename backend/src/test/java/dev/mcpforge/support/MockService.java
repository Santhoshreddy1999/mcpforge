package dev.mcpforge.support;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.Function;
import java.util.regex.Pattern;
import okhttp3.Headers;
import okhttp3.mockwebserver.Dispatcher;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import okhttp3.mockwebserver.RecordedRequest;

/**
 * A routable stand-in for the generator or runtime service. Routes match {@code METHOD path}
 * by regular expression; unmatched requests get a {@code 404}. Every request is recorded with
 * its body.
 */
public final class MockService {

    public record Recorded(String method, String path, Headers headers, String body) {
    }

    private record Route(String method, Pattern path, Function<Recorded, MockResponse> handler) {
    }

    private static final ObjectMapper MAPPER = new ObjectMapper();

    private final MockWebServer server = new MockWebServer();
    private final List<Route> routes = new CopyOnWriteArrayList<>();
    private final List<Recorded> requests = new CopyOnWriteArrayList<>();

    private MockService() {
        server.setDispatcher(new Dispatcher() {
            @Override
            public MockResponse dispatch(RecordedRequest request) {
                String path = request.getPath() == null ? "/" : request.getPath();
                String plainPath = path.contains("?") ? path.substring(0, path.indexOf('?')) : path;
                Recorded recorded = new Recorded(request.getMethod(), path, request.getHeaders(),
                        request.getBody().readUtf8());
                requests.add(recorded);
                for (int i = routes.size() - 1; i >= 0; i--) {
                    Route route = routes.get(i);
                    if (route.method().equals(request.getMethod()) && route.path().matcher(plainPath).matches()) {
                        return route.handler().apply(recorded);
                    }
                }
                return json(404, "{\"detail\":\"not mocked: " + request.getMethod() + " " + plainPath
                        + "\",\"code\":\"not_found\"}");
            }
        });
    }

    public static MockService start() {
        MockService service = new MockService();
        try {
            service.server.start();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        return service;
    }

    public String url() {
        String url = server.url("/").toString();
        return url.endsWith("/") ? url.substring(0, url.length() - 1) : url;
    }

    public MockService on(String method, String pathRegex, Function<Recorded, MockResponse> handler) {
        routes.add(new Route(method, Pattern.compile(pathRegex), handler));
        return this;
    }

    public MockService onJson(String method, String pathRegex, int status, String body) {
        return on(method, pathRegex, r -> json(status, body));
    }

    public List<Recorded> requests() {
        return List.copyOf(requests);
    }

    public List<Recorded> requests(String method, String pathRegex) {
        Pattern pattern = Pattern.compile(pathRegex);
        return requests.stream()
                .filter(r -> r.method().equals(method))
                .filter(r -> pattern.matcher(r.path().contains("?") ? r.path().substring(0, r.path().indexOf('?'))
                        : r.path()).matches())
                .toList();
    }

    public void reset() {
        routes.clear();
        requests.clear();
    }

    public static MockResponse json(int status, String body) {
        return new MockResponse().setResponseCode(status).setHeader("Content-Type", "application/json")
                .setBody(body);
    }

    public static MockResponse json(int status, Object body) {
        try {
            return json(status, MAPPER.writeValueAsString(body));
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }
}
