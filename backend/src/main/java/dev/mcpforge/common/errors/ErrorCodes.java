package dev.mcpforge.common.errors;

/** Stable machine-readable problem codes. The frontend switches on these values; never rename them. */
public final class ErrorCodes {

    public static final String VALIDATION_FAILED = "validation_failed";
    public static final String MALFORMED_REQUEST = "malformed_request";
    public static final String NOT_FOUND = "not_found";
    public static final String FORBIDDEN = "forbidden";
    public static final String INTERACTIVE_SESSION_REQUIRED = "interactive_session_required";
    public static final String CONFLICT = "conflict";
    public static final String STALE_VERSION = "stale_version";
    public static final String INVALID_STATE = "invalid_state";
    public static final String APPROVAL_REQUIRED = "approval_required";
    public static final String MISSING_CREDENTIALS = "missing_credentials";
    public static final String SERVER_NOT_RUNNING = "server_not_running";
    public static final String NO_VERSION = "no_version";
    public static final String GENERATOR_UNAVAILABLE = "generator_unavailable";
    public static final String RUNTIME_UNAVAILABLE = "runtime_unavailable";
    public static final String UPSTREAM_ERROR = "upstream_error";
    public static final String UPSTREAM_TIMEOUT = "upstream_timeout";
    public static final String RATE_LIMITED = "rate_limited";
    public static final String PAYLOAD_TOO_LARGE = "payload_too_large";
    public static final String UNAUTHORIZED = "unauthorized";
    public static final String ACCOUNT_LOCKED = "account_locked";
    public static final String TOKEN_REUSED = "token_reused";
    public static final String REGISTRATION_DISABLED = "registration_disabled";
    public static final String LINT_FAILED = "lint_failed";
    public static final String URL_NOT_ALLOWED = "url_not_allowed";
    public static final String SECRET_VARIABLE = "secret_variable";
    public static final String METHOD_NOT_ALLOWED = "method_not_allowed";
    public static final String UNSUPPORTED_MEDIA_TYPE = "unsupported_media_type";
    public static final String INTERNAL_ERROR = "internal_error";

    private ErrorCodes() {
    }
}
