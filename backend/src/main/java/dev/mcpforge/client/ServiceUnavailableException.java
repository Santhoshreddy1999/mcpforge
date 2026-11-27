package dev.mcpforge.client;

import dev.mcpforge.common.errors.ApiException;
import org.springframework.http.HttpStatus;

/** The service could not be reached, timed out on connect, or answered with a server error. */
public class ServiceUnavailableException extends RuntimeException {

    private final InternalService service;

    public ServiceUnavailableException(InternalService service, String message, Throwable cause) {
        super(message, cause);
        this.service = service;
    }

    public InternalService service() {
        return service;
    }

    public ApiException toApiException() {
        return new ApiException(HttpStatus.SERVICE_UNAVAILABLE, service.unavailableCode(),
                service.displayName() + " service is unavailable: " + getMessage());
    }
}
