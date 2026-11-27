package dev.mcpforge.manifest;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.mcpforge.common.errors.ApiException;
import dev.mcpforge.common.errors.FieldErrorDto;
import dev.mcpforge.common.json.JsonSupport;
import dev.mcpforge.config.McpforgeProperties;
import dev.mcpforge.manifest.ManifestSchemaValidator.SchemaError;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.springframework.stereotype.Component;

/**
 * Structural checks applied before a manifest is stored: size limit, JSON Schema and uniqueness
 * of names/keys/URIs (the constraints the canonical tables enforce). Linting stays with the
 * generator and runs on validate/preview/generate.
 */
@Component
public class ManifestChecks {

    private final ManifestSchemaValidator schema;
    private final JsonSupport json;
    private final long maxManifestBytes;

    public ManifestChecks(ManifestSchemaValidator schema, JsonSupport json, McpforgeProperties properties) {
        this.schema = schema;
        this.json = json;
        this.maxManifestBytes = properties.maxManifestSize().toBytes();
    }

    /** Accepts a manifest object or a JSON/YAML string and returns it as an object node. */
    public ObjectNode parse(JsonNode manifest) {
        JsonNode node = manifest;
        if (node != null && node.isTextual()) {
            if (node.asText().length() > maxManifestBytes) {
                throw ApiException.payloadTooLarge(maxManifestBytes);
            }
            node = json.parseDocument(node.asText());
        }
        if (node == null || !node.isObject()) {
            throw ApiException.validation("manifest", "must be a manifest object (or a JSON/YAML string)");
        }
        return (ObjectNode) node;
    }

    /** Throws {@code 413} or {@code 422 validation_failed} unless the manifest can be stored. */
    public void requireStorable(JsonNode manifest) {
        if (json.utf8Size(manifest) > maxManifestBytes) {
            throw ApiException.payloadTooLarge(maxManifestBytes);
        }
        List<SchemaError> schemaErrors = schema.validateManifest(manifest);
        if (!schemaErrors.isEmpty()) {
            throw ApiException.validation("The manifest does not match the MCPForge manifest schema")
                    .withErrors(schemaErrors.stream().map(e -> new FieldErrorDto(prefix(e.path()), e.message()))
                            .toList());
        }
        List<FieldErrorDto> duplicates = new ArrayList<>();
        unique(manifest.path("integrations"), "id", "integrations", duplicates);
        unique(manifest.path("tools"), "name", "tools", duplicates);
        unique(manifest.path("resources"), "name", "resources", duplicates);
        unique(manifest.path("resources"), "uri", "resources", duplicates);
        unique(manifest.path("prompts"), "name", "prompts", duplicates);
        if (!duplicates.isEmpty()) {
            throw ApiException.validation("The manifest contains duplicate names").withErrors(duplicates);
        }
    }

    /** Validates one manifest fragment (e.g. {@code ToolSpec}) and throws {@code 422} with field errors. */
    public void requireValidFragment(String definition, JsonNode fragment, String fieldPrefix) {
        List<SchemaError> errors = schema.validateDefinition(definition, fragment);
        if (!errors.isEmpty()) {
            throw ApiException.validation("The " + definition + " does not match the manifest schema")
                    .withErrors(errors.stream().map(e -> new FieldErrorDto(
                            fieldPrefix.isEmpty() ? e.path() : e.path().isEmpty() ? fieldPrefix
                                    : fieldPrefix + "." + e.path(), e.message())).toList());
        }
    }

    private static String prefix(String path) {
        return path.isEmpty() ? "manifest" : "manifest." + path;
    }

    private static void unique(JsonNode items, String field, String section, List<FieldErrorDto> errors) {
        if (!items.isArray()) {
            return;
        }
        Set<String> seen = new HashSet<>();
        for (int i = 0; i < items.size(); i++) {
            String value = items.get(i).path(field).asText(null);
            if (value != null && !seen.add(value)) {
                errors.add(new FieldErrorDto("manifest." + section + "[" + i + "]." + field,
                        "duplicate " + field + " '" + value + "'"));
            }
        }
    }
}
