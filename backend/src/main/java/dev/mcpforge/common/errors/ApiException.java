package dev.mcpforge.common.errors;

import com.fasterxml.jackson.databind.JsonNode;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;

/**
 * An error that maps one-to-one onto an RFC 9457 problem document. Services throw it; the
 * {@link GlobalExceptionHandler} and the security filters render it.
 */
public class ApiException extends RuntimeException {

    private final HttpStatus status;
    private final String code;
    private final List<FieldErrorDto> errors;
    private final JsonNode lint;
    private final Map<String, Object> extensions;
    private final Map<String, String> headers;

    public ApiException(HttpStatus status, String code, String detail) {
        this(status, code, detail, List.of(), null, Map.of(), Map.of());
    }

    private ApiException(HttpStatus status, String code, String detail, List<FieldErrorDto> errors, JsonNode lint,
                         Map<String, Object> extensions, Map<String, String> headers) {
        super(detail);
        this.status = status;
        this.code = code;
        this.errors = List.copyOf(errors);
        this.lint = lint;
        this.extensions = Map.copyOf(extensions);
        this.headers = Map.copyOf(headers);
    }

    public ApiException withErrors(Collection<FieldErrorDto> fieldErrors) {
        return new ApiException(status, code, getMessage(), List.copyOf(fieldErrors), lint, extensions, headers);
    }

    public ApiException withLint(JsonNode lintReport) {
        return new ApiException(status, code, getMessage(), errors, lintReport, extensions, headers);
    }

    public ApiException withExtension(String name, Object value) {
        Map<String, Object> copy = new LinkedHashMap<>(extensions);
        copy.put(name, value);
        return new ApiException(status, code, getMessage(), errors, lint, copy, headers);
    }

    public ApiException withHeader(String name, String value) {
        Map<String, String> copy = new LinkedHashMap<>(headers);
        copy.put(name, value);
        return new ApiException(status, code, getMessage(), errors, lint, extensions, copy);
    }

    public HttpStatus status() {
        return status;
    }

    public String code() {
        return code;
    }

    public String detail() {
        return getMessage();
    }

    public List<FieldErrorDto> errors() {
        return errors;
    }

    public JsonNode lint() {
        return lint;
    }

    public Map<String, Object> extensions() {
        return extensions;
    }

    public Map<String, String> headers() {
        return headers;
    }

    public static ApiException badRequest(String detail) {
        return new ApiException(HttpStatus.BAD_REQUEST, ErrorCodes.MALFORMED_REQUEST, detail);
    }

    public static ApiException validation(String detail) {
        return new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, ErrorCodes.VALIDATION_FAILED, detail);
    }

    public static ApiException validation(String field, String message) {
        return validation(message).withErrors(List.of(new FieldErrorDto(field, message)));
    }

    public static ApiException notFound(String what) {
        return new ApiException(HttpStatus.NOT_FOUND, ErrorCodes.NOT_FOUND, what + " not found");
    }

    public static ApiException forbidden(String detail) {
        return new ApiException(HttpStatus.FORBIDDEN, ErrorCodes.FORBIDDEN, detail);
    }

    public static ApiException conflict(String detail) {
        return new ApiException(HttpStatus.CONFLICT, ErrorCodes.CONFLICT, detail);
    }

    public static ApiException conflict(String code, String detail) {
        return new ApiException(HttpStatus.CONFLICT, code, detail);
    }

    public static ApiException unprocessable(String code, String detail) {
        return new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, code, detail);
    }

    public static ApiException unauthorized(String detail) {
        return new ApiException(HttpStatus.UNAUTHORIZED, ErrorCodes.UNAUTHORIZED, detail);
    }

    public static ApiException approvalRequired(String detail) {
        return new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, ErrorCodes.APPROVAL_REQUIRED, detail);
    }

    public static ApiException serverNotRunning(String detail) {
        return new ApiException(HttpStatus.CONFLICT, ErrorCodes.SERVER_NOT_RUNNING, detail);
    }

    public static ApiException payloadTooLarge(long limitBytes) {
        return new ApiException(HttpStatus.PAYLOAD_TOO_LARGE, ErrorCodes.PAYLOAD_TOO_LARGE,
                "Request body exceeds the limit of " + limitBytes + " bytes");
    }

    public static ApiException interactiveSessionRequired() {
        return new ApiException(HttpStatus.FORBIDDEN, ErrorCodes.INTERACTIVE_SESSION_REQUIRED,
                "This action requires an interactive user session; API keys cannot perform it");
    }
}
