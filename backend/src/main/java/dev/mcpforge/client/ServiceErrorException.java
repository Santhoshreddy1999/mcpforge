package dev.mcpforge.client;

import com.fasterxml.jackson.databind.JsonNode;
import dev.mcpforge.common.errors.ApiException;
import dev.mcpforge.common.errors.ErrorCodes;
import dev.mcpforge.common.errors.FieldErrorDto;
import java.util.ArrayList;
import java.util.List;
import org.springframework.http.HttpStatus;

/**
 * The service answered with a client error ({@code {detail, code, errors?}}) or a gateway error
 * (502/504) that should be surfaced to the caller.
 */
public class ServiceErrorException extends RuntimeException {

    private final InternalService service;
    private final int status;
    private final String code;
    private final JsonNode body;

    public ServiceErrorException(InternalService service, int status, String code, String detail, JsonNode body) {
        super(detail);
        this.service = service;
        this.status = status;
        this.code = code;
        this.body = body;
    }

    public InternalService service() {
        return service;
    }

    public int status() {
        return status;
    }

    public String code() {
        return code;
    }

    public JsonNode body() {
        return body;
    }

    public List<FieldErrorDto> fieldErrors() {
        List<FieldErrorDto> result = new ArrayList<>();
        JsonNode errors = body == null ? null : body.path("errors");
        if (errors != null && errors.isArray()) {
            for (JsonNode e : errors) {
                String path = e.path("path").isMissingNode() ? e.path("loc").asText("") : e.path("path").asText("");
                String message = e.path("message").isMissingNode() ? e.path("msg").asText("") : e.path("message").asText("");
                result.add(new FieldErrorDto(path, message));
            }
        }
        return result;
    }

    /** Default translation into the public problem vocabulary. */
    public ApiException toApiException() {
        String detail = getMessage() == null || getMessage().isBlank()
                ? service.displayName() + " rejected the request" : getMessage();
        return switch (status) {
            case 400, 422 -> {
                ApiException ex = ApiException.validation(detail).withErrors(fieldErrors());
                JsonNode lint = body == null ? null : body.get("lint");
                yield lint != null && lint.isObject() ? ex.withLint(lint) : ex;
            }
            case 404 -> new ApiException(HttpStatus.NOT_FOUND, ErrorCodes.NOT_FOUND, detail);
            case 409 -> new ApiException(HttpStatus.CONFLICT, code == null ? ErrorCodes.CONFLICT : code, detail);
            case 413 -> new ApiException(HttpStatus.PAYLOAD_TOO_LARGE, ErrorCodes.PAYLOAD_TOO_LARGE, detail);
            case 502 -> new ApiException(HttpStatus.BAD_GATEWAY, ErrorCodes.UPSTREAM_ERROR, detail);
            case 504 -> new ApiException(HttpStatus.GATEWAY_TIMEOUT, ErrorCodes.UPSTREAM_TIMEOUT, detail);
            default -> new ApiException(HttpStatus.SERVICE_UNAVAILABLE, service.unavailableCode(),
                    service.displayName() + " service error (" + status + "): " + detail);
        };
    }
}
