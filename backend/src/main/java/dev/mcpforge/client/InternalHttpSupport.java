package dev.mcpforge.client;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.mcpforge.config.McpforgeProperties;
import java.net.http.HttpClient;
import java.nio.charset.StandardCharsets;
import java.util.function.Supplier;
import org.springframework.http.HttpHeaders;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;

/**
 * Shared plumbing for the internal FastAPI services: base URL, {@code X-Internal-Token}, timeouts
 * and translation of transport failures and error bodies ({@code {detail, code, errors?}}).
 */
public abstract class InternalHttpSupport {

    public static final String TOKEN_HEADER = "X-Internal-Token";

    protected final RestClient rest;
    protected final InternalService service;
    protected final ObjectMapper mapper;

    protected InternalHttpSupport(InternalService service, McpforgeProperties.InternalService config,
                                  RestClient.Builder builder, ObjectMapper mapper) {
        this.service = service;
        this.mapper = mapper;
        HttpClient http = HttpClient.newBuilder()
                .version(HttpClient.Version.HTTP_1_1)
                .connectTimeout(config.connectTimeout())
                .followRedirects(HttpClient.Redirect.NEVER)
                .build();
        JdkClientHttpRequestFactory factory = new JdkClientHttpRequestFactory(http);
        factory.setReadTimeout(config.readTimeout());
        RestClient.Builder b = builder.clone()
                .baseUrl(stripTrailingSlash(config.url()))
                .requestFactory(factory)
                .defaultHeader(HttpHeaders.USER_AGENT, "mcpforge-backend");
        if (config.token() != null && !config.token().isBlank()) {
            b.defaultHeader(TOKEN_HEADER, config.token());
        }
        this.rest = b.build();
    }

    protected <T> T call(String operation, Supplier<T> request) {
        try {
            return request.get();
        } catch (RestClientResponseException e) {
            throw translate(operation, e);
        } catch (ResourceAccessException e) {
            String reason = e.getMostSpecificCause() == null ? e.getMessage()
                    : e.getMostSpecificCause().getClass().getSimpleName();
            throw new ServiceUnavailableException(service, operation + " failed: " + reason, e);
        } catch (RestClientException e) {
            throw new ServiceUnavailableException(service, operation + " failed: " + e.getClass().getSimpleName(), e);
        }
    }

    private RuntimeException translate(String operation, RestClientResponseException e) {
        int status = e.getStatusCode().value();
        JsonNode body = parse(e.getResponseBodyAsString(StandardCharsets.UTF_8));
        String code = body != null && body.path("code").isTextual() ? body.get("code").asText() : null;
        String detail = detail(body);
        if (status >= 500 && status != 502 && status != 504) {
            return new ServiceUnavailableException(service, operation + " returned " + status
                    + (detail == null ? "" : " (" + detail + ")"), e);
        }
        if (status == 401 || status == 403) {
            return new ServiceUnavailableException(service, operation + " was rejected (" + status
                    + "); check the internal service token configuration", e);
        }
        return new ServiceErrorException(service, status, code, detail, body);
    }

    private JsonNode parse(String text) {
        if (text == null || text.isBlank()) {
            return null;
        }
        try {
            return mapper.readTree(text);
        } catch (Exception ex) {
            return null;
        }
    }

    /** FastAPI returns either {@code detail: string} or, for request validation, {@code detail: [...]}. */
    private static String detail(JsonNode body) {
        if (body == null) {
            return null;
        }
        JsonNode detail = body.get("detail");
        if (detail == null || detail.isNull()) {
            return null;
        }
        if (detail.isTextual()) {
            return detail.asText();
        }
        if (detail.isArray() && !detail.isEmpty()) {
            JsonNode first = detail.get(0);
            String msg = first.path("msg").asText(first.path("message").asText("invalid request"));
            return "Request validation failed: " + msg;
        }
        return detail.toString();
    }

    private static String stripTrailingSlash(String url) {
        return url != null && url.endsWith("/") ? url.substring(0, url.length() - 1) : url;
    }
}
