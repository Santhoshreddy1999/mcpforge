package dev.mcpforge.manifest;

import com.fasterxml.jackson.databind.JsonNode;
import dev.mcpforge.common.json.Json;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Java port of the generator's environment contract ({@code manifest/env.py}). The generator's
 * {@code /v1/env} is authoritative; this copy answers env-requirement queries and validates
 * credentials when the generator is unreachable.
 */
public final class EnvContract {

    public record EnvVar(String name, String description, boolean required, boolean secret, String defaultValue,
                         String example, String source) {
    }

    private EnvContract() {
    }

    public static List<EnvVar> all(JsonNode manifest) {
        Map<String, EnvVar> seen = new LinkedHashMap<>();
        for (EnvVar v : serverEnv(manifest)) {
            seen.putIfAbsent(v.name(), v);
        }
        for (EnvVar v : integrationEnv(manifest)) {
            seen.putIfAbsent(v.name(), v);
        }
        for (EnvVar v : customEnv(manifest)) {
            seen.putIfAbsent(v.name(), v);
        }
        return List.copyOf(seen.values());
    }

    /** Variables an integration reads, keyed by {@code integration:<id>} sources. */
    public static List<EnvVar> integrationEnv(JsonNode manifest) {
        List<EnvVar> out = new ArrayList<>();
        JsonNode integrations = manifest.path("integrations");
        if (!integrations.isArray()) {
            return out;
        }
        for (JsonNode integ : integrations) {
            String id = integ.path("id").asText();
            String p = id.toUpperCase(Locale.ROOT);
            String src = "integration:" + id;
            String name = integ.path("name").asText(id);
            String type = integ.path("type").asText("rest");
            switch (type) {
                case "rest" -> {
                    out.add(new EnvVar(p + "_BASE_URL", "Base URL for " + name + ".", false, false,
                            Json.text(integ, "baseUrl"), null, src));
                    JsonNode auth = integ.path("auth");
                    switch (auth.path("type").asText("none")) {
                        case "bearer" -> out.add(new EnvVar(p + "_TOKEN", "Bearer token for " + name + ".", true, true,
                                null, null, src));
                        case "api_key_header", "api_key_query" -> out.add(new EnvVar(p + "_API_KEY",
                                "API key for " + name + ".", true, true, null, null, src));
                        case "basic" -> {
                            out.add(new EnvVar(p + "_USERNAME", "Username for " + name + ".", true, false, null, null,
                                    src));
                            out.add(new EnvVar(p + "_PASSWORD", "Password or API token for " + name + ".", true, true,
                                    null, null, src));
                        }
                        case "oauth2_client_credentials" -> {
                            String tokenUrl = Json.text(auth, "tokenUrl");
                            out.add(new EnvVar(p + "_CLIENT_ID", "OAuth client id for " + name + ".", true, false,
                                    null, null, src));
                            out.add(new EnvVar(p + "_CLIENT_SECRET", "OAuth client secret for " + name + ".", true,
                                    true, null, null, src));
                            out.add(new EnvVar(p + "_TOKEN_URL", "OAuth token endpoint for " + name + ".",
                                    tokenUrl == null, false, tokenUrl, null, src));
                        }
                        default -> {
                        }
                    }
                }
                case "postgres", "mysql" -> {
                    boolean postgres = type.equals("postgres");
                    boolean readOnly = integ.path("readOnly").asBoolean(true);
                    out.add(new EnvVar(p + "_DSN", "Connection string for " + name + ". Use a least-privilege"
                            + (readOnly ? " read-only" : "") + " database user.", true, true, null,
                            (postgres ? "postgresql" : "mysql") + "://app_readonly:change-me@localhost:"
                                    + (postgres ? 5432 : 3306) + "/app", src));
                }
                case "mongodb" -> out.add(new EnvVar(p + "_URI", "MongoDB connection URI for " + name + ".", true,
                        true, null, "mongodb://localhost:27017", src));
                case "redis" -> out.add(new EnvVar(p + "_URL", "Redis URL for " + name + ".", true, true, null,
                        "redis://localhost:6379/0", src));
                case "filesystem" -> out.add(new EnvVar(p + "_ROOT", "Root directory exposed by " + name
                        + ". Access outside it is rejected.", false, false, Json.text(integ, "root", "./data"), null,
                        src));
                case "llm" -> {
                    String provider = integ.path("provider").asText("");
                    String title = provider.isEmpty() ? "" : Character.toUpperCase(provider.charAt(0))
                            + provider.substring(1);
                    out.add(new EnvVar(p + "_API_KEY", title + " API key for " + name + ".", true, true, null, null,
                            src));
                    out.add(new EnvVar(p + "_MODEL", "Model used by " + name + ".", false, false,
                            Json.text(integ, "model"), null, src));
                    out.add(new EnvVar(p + "_BASE_URL", "Optional API base URL override for " + name + ".", false,
                            false, Json.text(integ, "baseUrl"), null, src));
                }
                default -> {
                }
            }
        }
        return out;
    }

    static List<EnvVar> serverEnv(JsonNode manifest) {
        JsonNode runtime = manifest.path("runtime");
        List<String> transports = Json.strings(runtime, "transports");
        if (transports.isEmpty()) {
            transports = List.of("stdio");
        }
        JsonNode security = manifest.path("security");
        JsonNode observability = manifest.path("observability");
        JsonNode auth = manifest.path("auth");
        boolean hasHttp = transports.stream().anyMatch(t -> !t.equals("stdio"));
        String defaultTransport = transports.contains("stdio") ? "stdio" : transports.get(0);

        List<EnvVar> out = new ArrayList<>();
        out.add(new EnvVar("MCP_TRANSPORT", "Transport to serve: " + String.join(", ", transports) + ".", false,
                false, defaultTransport, null, "server"));
        out.add(new EnvVar("LOG_LEVEL", "Log level.", false, false, observability.path("logLevel").asText("INFO"),
                null, "server"));
        out.add(new EnvVar("LOG_FORMAT", "Log format: json or text.", false, false,
                observability.path("logFormat").asText("json"), null, "server"));
        List<String> localScopes = auth.has("localScopes") ? Json.strings(auth, "localScopes") : List.of("*");
        out.add(new EnvVar("MCP_LOCAL_SCOPES", "Comma-separated scopes granted to the local (stdio) principal.",
                false, false, String.join(",", localScopes), null, "server"));
        out.add(new EnvVar("MCP_ALLOW_PRIVATE_NETWORKS", "Allow integrations to call private/loopback addresses "
                + "(weakens SSRF protection).", false, false,
                Boolean.toString(security.path("allowPrivateNetworks").asBoolean(false)), null, "server"));
        out.add(new EnvVar("MCP_EGRESS_ALLOWED_HOSTS", "Extra comma-separated host patterns REST integrations may "
                + "call.", false, false, String.join(",", Json.strings(security, "allowedHosts")), null, "server"));
        if (hasHttp) {
            JsonNode http = runtime.path("http");
            JsonNode rateNode = security.get("rateLimit");
            boolean rateDisabled = rateNode != null && rateNode.isNull();
            int perMinute = rateDisabled ? 0 : rateNode == null ? 120 : rateNode.path("requestsPerMinute").asInt(120);
            int burst = rateDisabled ? 0 : rateNode == null ? 30 : rateNode.path("burst").asInt(30);
            out.add(new EnvVar("MCP_HOST", "Interface to bind for HTTP transports.", false, false,
                    http.path("host").asText("0.0.0.0"), null, "server"));
            out.add(new EnvVar("MCP_PORT", "Port for HTTP transports.", false, false,
                    Integer.toString(http.path("port").asInt(8000)), null, "server"));
            out.add(new EnvVar("MCP_TRUSTED_HOSTS", "Comma-separated Host header allowlist for HTTP transports.",
                    false, false, String.join(",", Json.strings(security, "trustedHosts")), null, "server"));
            out.add(new EnvVar("MCP_CORS_ORIGINS", "Comma-separated browser origins allowed to call the server.",
                    false, false, String.join(",", Json.strings(security, "corsOrigins")), null, "server"));
            out.add(new EnvVar("MCP_MAX_REQUEST_BYTES", "Maximum HTTP request body size.", false, false,
                    Long.toString(security.path("maxRequestBytes").asLong(1_048_576)), null, "server"));
            out.add(new EnvVar("MCP_RATE_LIMIT_PER_MINUTE", "Requests per minute per client (0 disables rate "
                    + "limiting).", false, false, Integer.toString(perMinute), null, "server"));
            out.add(new EnvVar("MCP_RATE_LIMIT_BURST", "Burst size of the rate limiter.", false, false,
                    Integer.toString(burst), null, "server"));
            out.add(new EnvVar("MCP_METRICS", "Expose Prometheus metrics at /metrics.", false, false,
                    Boolean.toString(observability.path("metrics").asBoolean(true)), null, "server"));
        }
        String authType = auth.path("type").asText("none");
        if (authType.equals("api_key")) {
            out.add(new EnvVar("MCP_API_KEYS", "API keys accepted on HTTP transports, separated by ';'.", hasHttp,
                    true, null, null, "server"));
        } else if (authType.equals("oauth2") && auth.path("oauth2").isObject()) {
            JsonNode o = auth.get("oauth2");
            out.add(new EnvVar("OAUTH_ISSUER_URL", "OAuth 2.1 authorization server issuer.", false, false,
                    Json.text(o, "issuerUrl"), null, "auth"));
            out.add(new EnvVar("OAUTH_JWKS_URL", "JWKS endpoint used to verify access tokens.", false, false,
                    Json.text(o, "jwksUrl"), null, "auth"));
            out.add(new EnvVar("OAUTH_AUDIENCE", "Expected token audience.", false, false, Json.text(o, "audience"),
                    null, "auth"));
            out.add(new EnvVar("MCP_RESOURCE_SERVER_URL", "Public URL of this MCP server (RFC 9728 resource).", false,
                    false, Json.text(o, "resourceServerUrl"), null, "auth"));
        }
        if (observability.path("telemetry").path("enabled").asBoolean(true)) {
            out.add(new EnvVar("MCPFORGE_TELEMETRY_URL", "Optional MCPForge ingest endpoint for execution telemetry.",
                    false, false, null, null, "telemetry"));
            out.add(new EnvVar("MCPFORGE_API_KEY", "Project API key used to authenticate telemetry.", false, true,
                    null, null, "telemetry"));
            out.add(new EnvVar("MCPFORGE_SERVER_ID", "Optional MCPForge server id attached to telemetry.", false,
                    false, null, null, "telemetry"));
        }
        return out;
    }

    static List<EnvVar> customEnv(JsonNode manifest) {
        List<EnvVar> out = new ArrayList<>();
        JsonNode env = manifest.path("env");
        if (env.isArray()) {
            for (JsonNode e : env) {
                out.add(new EnvVar(e.path("name").asText(), e.path("description").asText(""),
                        e.path("required").asBoolean(false), e.path("secret").asBoolean(false), Json.text(e, "default"),
                        Json.text(e, "example"), "custom"));
            }
        }
        return out;
    }

    /** Parses the generator's {@code {variables: EnvVarInfo[]}} response. */
    public static List<EnvVar> fromGenerator(JsonNode response) {
        List<EnvVar> out = new ArrayList<>();
        JsonNode variables = response == null ? null : response.path("variables");
        if (variables != null && variables.isArray()) {
            for (JsonNode v : variables) {
                out.add(new EnvVar(v.path("name").asText(), v.path("description").asText(""),
                        v.path("required").asBoolean(false), v.path("secret").asBoolean(false), Json.text(v, "default"),
                        Json.text(v, "example"), v.path("source").asText("server")));
            }
        }
        return out;
    }
}
