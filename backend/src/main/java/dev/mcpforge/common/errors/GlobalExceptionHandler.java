package dev.mcpforge.common.errors;

import dev.mcpforge.client.ServiceErrorException;
import dev.mcpforge.client.ServiceUnavailableException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.ConstraintViolationException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.orm.ObjectOptimisticLockingFailureException;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.AuthenticationException;
import org.springframework.validation.BindException;
import org.springframework.web.HttpMediaTypeNotSupportedException;
import org.springframework.web.HttpRequestMethodNotSupportedException;
import org.springframework.web.bind.MissingRequestHeaderException;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.HandlerMethodValidationException;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.multipart.MaxUploadSizeExceededException;
import org.springframework.web.servlet.resource.NoResourceFoundException;

@RestControllerAdvice
public class GlobalExceptionHandler {

    private static final Logger log = LoggerFactory.getLogger(GlobalExceptionHandler.class);

    private final ProblemRenderer renderer;

    public GlobalExceptionHandler(ProblemRenderer renderer) {
        this.renderer = renderer;
    }

    @ExceptionHandler(ApiException.class)
    public ResponseEntity<Map<String, Object>> handleApi(ApiException ex, HttpServletRequest request) {
        if (ex.status().is5xxServerError()) {
            log.warn("{} {} -> {} {}: {}", request.getMethod(), request.getRequestURI(), ex.status().value(),
                    ex.code(), ex.detail());
        }
        return render(ex, request);
    }

    @ExceptionHandler(BindException.class)
    public ResponseEntity<Map<String, Object>> handleBind(BindException ex, HttpServletRequest request) {
        List<FieldErrorDto> errors = new ArrayList<>();
        ex.getBindingResult().getFieldErrors()
                .forEach(fe -> errors.add(new FieldErrorDto(fe.getField(), fe.getDefaultMessage())));
        ex.getBindingResult().getGlobalErrors()
                .forEach(ge -> errors.add(new FieldErrorDto(ge.getObjectName(), ge.getDefaultMessage())));
        return render(ApiException.validation("Request validation failed").withErrors(errors), request);
    }

    @ExceptionHandler(HandlerMethodValidationException.class)
    public ResponseEntity<Map<String, Object>> handleMethodValidation(HandlerMethodValidationException ex,
                                                                      HttpServletRequest request) {
        List<FieldErrorDto> errors = new ArrayList<>();
        ex.getParameterValidationResults().forEach(result -> result.getResolvableErrors().forEach(err ->
                errors.add(new FieldErrorDto(result.getMethodParameter().getParameterName(),
                        err.getDefaultMessage()))));
        return render(ApiException.validation("Request validation failed").withErrors(errors), request);
    }

    @ExceptionHandler(ConstraintViolationException.class)
    public ResponseEntity<Map<String, Object>> handleConstraint(ConstraintViolationException ex,
                                                                HttpServletRequest request) {
        List<FieldErrorDto> errors = ex.getConstraintViolations().stream()
                .map(v -> new FieldErrorDto(v.getPropertyPath().toString(), v.getMessage()))
                .toList();
        return render(ApiException.validation("Request validation failed").withErrors(errors), request);
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    public ResponseEntity<Map<String, Object>> handleUnreadable(HttpMessageNotReadableException ex,
                                                                HttpServletRequest request) {
        Throwable cause = ex;
        while (cause != null) {
            if (cause instanceof PayloadTooLargeException tooLarge) {
                return render(ApiException.payloadTooLarge(tooLarge.limitBytes()), request);
            }
            cause = cause.getCause();
        }
        // The parser message may echo request content (credential values); never return it verbatim.
        return render(ApiException.badRequest("Malformed or unreadable JSON request body"), request);
    }

    @ExceptionHandler({MissingServletRequestParameterException.class, MissingRequestHeaderException.class,
            MethodArgumentTypeMismatchException.class})
    public ResponseEntity<Map<String, Object>> handleBadParameter(Exception ex, HttpServletRequest request) {
        String detail = switch (ex) {
            case MissingServletRequestParameterException m -> "Missing query parameter '" + m.getParameterName() + "'";
            case MissingRequestHeaderException m -> "Missing header '" + m.getHeaderName() + "'";
            case MethodArgumentTypeMismatchException m -> "Invalid value for parameter '" + m.getName() + "'";
            default -> "Invalid request";
        };
        return render(ApiException.badRequest(detail), request);
    }

    @ExceptionHandler({ObjectOptimisticLockingFailureException.class, jakarta.persistence.OptimisticLockException.class,
            org.hibernate.StaleStateException.class})
    public ResponseEntity<Map<String, Object>> handleOptimisticLock(Exception ex, HttpServletRequest request) {
        return render(ApiException.conflict(ErrorCodes.STALE_VERSION,
                "The resource was modified concurrently; reload and retry"), request);
    }

    @ExceptionHandler({DataIntegrityViolationException.class, org.hibernate.exception.ConstraintViolationException.class})
    public ResponseEntity<Map<String, Object>> handleIntegrity(Exception ex, HttpServletRequest request) {
        Throwable root = ex;
        while (root.getCause() != null && root.getCause() != root) {
            root = root.getCause();
        }
        log.info("Data integrity violation on {} {}: {}", request.getMethod(), request.getRequestURI(),
                root.getMessage());
        return render(ApiException.conflict("The change conflicts with existing data (duplicate name or key, "
                + "or a dependent record exists)"), request);
    }

    @ExceptionHandler(ServiceUnavailableException.class)
    public ResponseEntity<Map<String, Object>> handleUnavailable(ServiceUnavailableException ex,
                                                                 HttpServletRequest request) {
        return handleApi(ex.toApiException(), request);
    }

    @ExceptionHandler(ServiceErrorException.class)
    public ResponseEntity<Map<String, Object>> handleServiceError(ServiceErrorException ex,
                                                                  HttpServletRequest request) {
        return handleApi(ex.toApiException(), request);
    }

    @ExceptionHandler(AccessDeniedException.class)
    public ResponseEntity<Map<String, Object>> handleAccessDenied(AccessDeniedException ex,
                                                                  HttpServletRequest request) {
        return render(ApiException.forbidden("Access denied"), request);
    }

    @ExceptionHandler(AuthenticationException.class)
    public ResponseEntity<Map<String, Object>> handleAuthentication(AuthenticationException ex,
                                                                    HttpServletRequest request) {
        return render(ApiException.unauthorized("Authentication required"), request);
    }

    @ExceptionHandler(NoResourceFoundException.class)
    public ResponseEntity<Map<String, Object>> handleNoResource(NoResourceFoundException ex,
                                                                HttpServletRequest request) {
        return render(ApiException.notFound("Resource"), request);
    }

    @ExceptionHandler(HttpRequestMethodNotSupportedException.class)
    public ResponseEntity<Map<String, Object>> handleMethod(HttpRequestMethodNotSupportedException ex,
                                                            HttpServletRequest request) {
        return render(new ApiException(HttpStatus.METHOD_NOT_ALLOWED, ErrorCodes.METHOD_NOT_ALLOWED,
                "Method " + ex.getMethod() + " is not supported for this resource"), request);
    }

    @ExceptionHandler(HttpMediaTypeNotSupportedException.class)
    public ResponseEntity<Map<String, Object>> handleMediaType(HttpMediaTypeNotSupportedException ex,
                                                               HttpServletRequest request) {
        return render(new ApiException(HttpStatus.UNSUPPORTED_MEDIA_TYPE, ErrorCodes.UNSUPPORTED_MEDIA_TYPE,
                "Content type is not supported; use application/json"), request);
    }

    @ExceptionHandler(MaxUploadSizeExceededException.class)
    public ResponseEntity<Map<String, Object>> handleUploadSize(MaxUploadSizeExceededException ex,
                                                                HttpServletRequest request) {
        return render(ApiException.payloadTooLarge(ex.getMaxUploadSize()), request);
    }

    @ExceptionHandler(Exception.class)
    public ResponseEntity<Map<String, Object>> handleUnexpected(Exception ex, HttpServletRequest request) {
        log.error("Unhandled error on {} {}", request.getMethod(), request.getRequestURI(), ex);
        return render(new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, ErrorCodes.INTERNAL_ERROR,
                "An unexpected error occurred"), request);
    }

    private ResponseEntity<Map<String, Object>> render(ApiException ex, HttpServletRequest request) {
        HttpHeaders headers = new HttpHeaders();
        ex.headers().forEach(headers::set);
        return ResponseEntity.status(ex.status())
                .headers(headers)
                .contentType(ProblemRenderer.PROBLEM_JSON)
                .body(renderer.body(ex, request.getRequestURI()));
    }
}
