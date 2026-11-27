package dev.mcpforge.client;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.mcpforge.config.McpforgeProperties;
import java.util.Map;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

/** Typed client of the generator service (see docs/api/generator-api.md). */
@Component
public class GeneratorClient extends InternalHttpSupport {

    public record GeneratedZip(byte[] zip, String manifestHash) {
    }

    public GeneratorClient(McpforgeProperties properties, RestClient.Builder builder, ObjectMapper mapper) {
        super(InternalService.GENERATOR, properties.generator(), builder, mapper);
    }

    public JsonNode health() {
        return call("GET /healthz", () -> rest.get().uri("/healthz").retrieve().body(JsonNode.class));
    }

    /** Always 200: {@code {valid, manifest?, lint, schemaErrors}}. */
    public JsonNode validate(JsonNode manifest) {
        return post("POST /v1/validate", "/v1/validate", Map.of("manifest", manifest));
    }

    /** {@code {files, manifest, lint, summary}}; 422 when schema or lint errors exist. */
    public JsonNode generate(JsonNode manifest) {
        return post("POST /v1/generate", "/v1/generate", Map.of("manifest", manifest));
    }

    public GeneratedZip generateZip(JsonNode manifest) {
        return call("POST /v1/generate (zip)", () -> {
            ResponseEntity<byte[]> response = rest.post().uri("/v1/generate")
                    .contentType(MediaType.APPLICATION_JSON)
                    .accept(MediaType.parseMediaType("application/zip"))
                    .body(Map.of("manifest", manifest))
                    .retrieve()
                    .toEntity(byte[].class);
            byte[] body = response.getBody() == null ? new byte[0] : response.getBody();
            return new GeneratedZip(body, response.getHeaders().getFirst("X-Manifest-Hash"));
        });
    }

    /** {@code {variables: EnvVarInfo[]}}. */
    public JsonNode env(JsonNode manifest) {
        return post("POST /v1/env", "/v1/env", Map.of("manifest", manifest));
    }

    /** {@code {configs: ClientConfig[]}}. */
    public JsonNode clientConfig(JsonNode manifest, ObjectNode connection) {
        return post("POST /v1/client-config", "/v1/client-config",
                Map.of("manifest", manifest, "connection", connection));
    }

    /** {@code {files: GeneratedFile[], instructions: string[]}}. */
    public JsonNode deploymentBundle(ObjectNode request) {
        return post("POST /v1/deployment-bundle", "/v1/deployment-bundle", request);
    }

    public JsonNode templates() {
        return call("GET /v1/templates", () -> rest.get().uri("/v1/templates").retrieve().body(JsonNode.class));
    }

    public JsonNode template(String id) {
        return call("GET /v1/templates/{id}", () -> rest.get().uri("/v1/templates/{id}", id).retrieve()
                .body(JsonNode.class));
    }

    public JsonNode importOpenApi(ObjectNode request) {
        return post("POST /v1/import/openapi", "/v1/import/openapi", request);
    }

    public JsonNode introspect(ObjectNode request) {
        return post("POST /v1/introspect", "/v1/introspect", request);
    }

    public JsonNode testIntegration(ObjectNode request) {
        return post("POST /v1/integrations/test", "/v1/integrations/test", request);
    }

    public JsonNode aiProviders() {
        return call("GET /v1/ai/providers", () -> rest.get().uri("/v1/ai/providers").retrieve().body(JsonNode.class));
    }

    public JsonNode aiSpec(ObjectNode request) {
        return post("POST /v1/ai/spec", "/v1/ai/spec", request);
    }

    public JsonNode aiAssist(ObjectNode request) {
        return post("POST /v1/ai/assist", "/v1/ai/assist", request);
    }

    private JsonNode post(String operation, String path, Object body) {
        return call(operation, () -> rest.post().uri(path)
                .contentType(MediaType.APPLICATION_JSON)
                .accept(MediaType.APPLICATION_JSON)
                .body(body)
                .retrieve()
                .body(JsonNode.class));
    }
}
