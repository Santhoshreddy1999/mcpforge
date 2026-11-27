package dev.mcpforge.common.errors;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;

/** Renders {@link ApiException}s as {@code application/problem+json} bodies (RFC 9457). */
@Component
public class ProblemRenderer {

    public static final MediaType PROBLEM_JSON = MediaType.APPLICATION_PROBLEM_JSON;
    private static final String TYPE_BASE = "https://mcpforge.dev/problems/";

    private final ObjectMapper objectMapper;

    public ProblemRenderer(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    public Map<String, Object> body(ApiException ex, String instance) {
        HttpStatus status = ex.status();
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("type", TYPE_BASE + ex.code().replace('_', '-'));
        body.put("title", status.getReasonPhrase());
        body.put("status", status.value());
        if (ex.detail() != null) {
            body.put("detail", ex.detail());
        }
        if (instance != null) {
            body.put("instance", instance);
        }
        body.put("code", ex.code());
        if (!ex.errors().isEmpty()) {
            body.put("errors", ex.errors());
        }
        if (ex.lint() != null && !ex.lint().isNull()) {
            body.put("lint", ex.lint());
        }
        ex.extensions().forEach(body::putIfAbsent);
        return body;
    }

    /** Writes a problem directly to the servlet response; used by filters that run before MVC. */
    public void write(HttpServletRequest request, HttpServletResponse response, ApiException ex) throws IOException {
        if (response.isCommitted()) {
            return;
        }
        response.resetBuffer();
        response.setStatus(ex.status().value());
        response.setContentType(PROBLEM_JSON.toString());
        response.setCharacterEncoding("UTF-8");
        ex.headers().forEach(response::setHeader);
        objectMapper.writeValue(response.getOutputStream(), body(ex, request.getRequestURI()));
    }
}
