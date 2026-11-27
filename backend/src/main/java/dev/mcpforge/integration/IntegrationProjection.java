package dev.mcpforge.integration;

import com.fasterxml.jackson.databind.JsonNode;
import dev.mcpforge.common.json.Json;
import org.springframework.stereotype.Component;

/** Keeps {@code api_connections} / {@code database_connections} in sync with integration configs. */
@Component
public class IntegrationProjection {

    private final ApiConnectionRepository apiConnections;
    private final DatabaseConnectionRepository databaseConnections;

    public IntegrationProjection(ApiConnectionRepository apiConnections,
                                 DatabaseConnectionRepository databaseConnections) {
        this.apiConnections = apiConnections;
        this.databaseConnections = databaseConnections;
    }

    public void sync(Integration integration) {
        JsonNode config = integration.getConfig();
        if ("rest".equals(integration.getType())) {
            ApiConnection connection = apiConnections.findById(integration.getId())
                    .orElseGet(() -> new ApiConnection(integration.getId()));
            JsonNode openapi = config.path("openapi");
            connection.update(Json.text(config, "baseUrl", ""), Json.text(config, "preset", "generic"),
                    config.path("auth").path("type").asText("none"), Json.strings(config, "allowedHosts"),
                    Json.text(openapi, "title"), Json.text(openapi, "version"), Json.text(openapi, "sourceUrl"));
            apiConnections.save(connection);
        } else if (integration.isDatabase()) {
            DatabaseConnection connection = databaseConnections.findById(integration.getId())
                    .orElseGet(() -> new DatabaseConnection(integration.getId()));
            connection.update(integration.getType(), Json.text(config, "database"),
                    Json.text(config, "defaultSchema"), integration.isReadOnly());
            databaseConnections.save(connection);
        }
    }
}
