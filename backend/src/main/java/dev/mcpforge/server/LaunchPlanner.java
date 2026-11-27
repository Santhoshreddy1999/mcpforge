package dev.mcpforge.server;

import com.fasterxml.jackson.databind.JsonNode;
import dev.mcpforge.common.errors.ApiException;
import dev.mcpforge.common.errors.ErrorCodes;
import dev.mcpforge.common.errors.FieldErrorDto;
import dev.mcpforge.common.json.Json;
import dev.mcpforge.environment.EnvironmentResolver;
import dev.mcpforge.environment.EnvironmentResolver.Resolution;
import dev.mcpforge.manifest.EnvCatalog;
import dev.mcpforge.manifest.EnvContract.EnvVar;
import dev.mcpforge.manifest.EnvRequirementService;
import dev.mcpforge.project.Project;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Computes the environment of a sandbox run: the generator's env contract defaults, then the
 * project environment's variables, then decrypted credentials. Required variables that remain
 * unset fail with {@code 422 missing_credentials}, except connection variables of integrations
 * with dev fixtures in {@code development}, which the runtime satisfies with dev services.
 */
@Component
public class LaunchPlanner {

    public static final String SANDBOX_TRANSPORT = "streamable-http";

    /** Variables the backend sets itself for sandbox runs; never reported as missing. */
    static final Set<String> MANAGED = Set.of("MCP_TRANSPORT", "MCP_HOST", "MCP_PORT", "MCP_API_KEYS",
            "MCPFORGE_TELEMETRY_URL", "MCPFORGE_API_KEY", "MCPFORGE_SERVER_ID");

    public record LaunchPlan(Map<String, String> values, boolean authEnforced, boolean telemetry,
                             boolean devServices, int port, String path, String language) {

        @Override
        public String toString() {
            return "LaunchPlan[variables=" + values.keySet() + ", authEnforced=" + authEnforced + ", telemetry="
                    + telemetry + ", devServices=" + devServices + ", port=" + port + ", path=" + path + "]";
        }
    }

    private final EnvCatalog catalog;
    private final EnvironmentResolver resolver;
    private final TransactionTemplate readTx;

    public LaunchPlanner(EnvCatalog catalog, EnvironmentResolver resolver,
                         PlatformTransactionManager transactionManager) {
        this.catalog = catalog;
        this.resolver = resolver;
        this.readTx = new TransactionTemplate(transactionManager);
        this.readTx.setReadOnly(true);
    }

    public LaunchPlan plan(Project project, JsonNode manifest, String environment) {
        JsonNode runtime = manifest.path("runtime");
        List<String> transports = Json.strings(runtime, "transports");
        if (!transports.isEmpty() && !transports.contains(SANDBOX_TRANSPORT)) {
            throw ApiException.unprocessable(ErrorCodes.VALIDATION_FAILED,
                            "Sandbox runs serve the streamable-http transport; add it to runtime.transports")
                    .withErrors(List.of(new FieldErrorDto("runtime.transports", "must include streamable-http")));
        }
        List<EnvVar> contract = catalog.variables(manifest);
        Resolution explicit = readTx.execute(s -> resolver.resolve(project, environment, List.of()));
        // Only variables the generated server reads are passed; unrelated project secrets stay out.
        Map<String, String> values = new LinkedHashMap<>();
        for (EnvVar v : contract) {
            String value = explicit.values().get(v.name());
            if (value != null) {
                values.put(v.name(), value);
            } else if (v.defaultValue() != null && !v.defaultValue().isEmpty()) {
                values.put(v.name(), v.defaultValue());
            }
        }

        String authType = manifest.path("auth").path("type").asText("none");
        boolean authEnforced = authType.equals("api_key") || authType.equals("oauth2");
        boolean telemetry = manifest.path("observability").path("telemetry").path("enabled").asBoolean(true);
        Map<String, String> fixtureVars = EnvRequirementService.DEFAULT_ENVIRONMENT.equals(environment)
                ? fixtureConnectionVariables(manifest) : Map.of();

        boolean devServices = false;
        List<FieldErrorDto> missing = new ArrayList<>();
        for (EnvVar v : contract) {
            if (MANAGED.contains(v.name())) {
                continue;
            }
            boolean configured = explicit.values().containsKey(v.name())
                    && !explicit.values().get(v.name()).isBlank();
            if (fixtureVars.containsKey(v.name()) && !configured) {
                values.remove(v.name());
                devServices = true;
                continue;
            }
            String value = values.get(v.name());
            if (!v.required() || (value != null && !value.isBlank())) {
                continue;
            }
            String reason = explicit.externalOnly().contains(v.name())
                    ? "stored as an external secret reference, which sandbox runs cannot resolve"
                    : v.description() == null || v.description().isBlank() ? "required variable is not set"
                    : v.description();
            missing.add(new FieldErrorDto(v.name(), reason));
        }
        if (!missing.isEmpty()) {
            List<String> names = missing.stream().map(FieldErrorDto::field).toList();
            throw ApiException.unprocessable(ErrorCodes.MISSING_CREDENTIALS, "Required environment variables are "
                            + "not configured for environment '" + environment + "': " + String.join(", ", names))
                    .withErrors(missing)
                    .withExtension("missing", names)
                    .withExtension("environment", environment);
        }
        JsonNode http = runtime.path("http");
        int port = http.path("port").asInt(8000);
        String path = http.path("path").asText("/mcp");
        String language = runtime.path("language").asText(project.getLanguage());
        return new LaunchPlan(values, authEnforced, telemetry, devServices, port, path, language);
    }

    /** Connection variable per integration with dev fixtures, e.g. {@code CATALOG_DB_DSN -> catalog_db}. */
    static Map<String, String> fixtureConnectionVariables(JsonNode manifest) {
        JsonNode fixtures = manifest.path("devFixtures");
        Map<String, String> types = new HashMap<>();
        for (JsonNode integ : manifest.path("integrations")) {
            types.put(integ.path("id").asText(), integ.path("type").asText(""));
        }
        Map<String, String> out = new LinkedHashMap<>();
        Set<String> seen = new HashSet<>();
        for (String kind : List.of("sql", "mongo", "redis", "files")) {
            JsonNode section = fixtures.path(kind);
            if (!section.isObject()) {
                continue;
            }
            section.fieldNames().forEachRemaining(id -> {
                if (!seen.add(id)) {
                    return;
                }
                String prefix = id.toUpperCase(Locale.ROOT);
                String variable = switch (types.getOrDefault(id, "")) {
                    case "postgres", "mysql" -> prefix + "_DSN";
                    case "mongodb" -> prefix + "_URI";
                    case "redis" -> prefix + "_URL";
                    case "filesystem" -> prefix + "_ROOT";
                    default -> null;
                };
                if (variable != null) {
                    out.put(variable, id);
                }
            });
        }
        return out;
    }
}
