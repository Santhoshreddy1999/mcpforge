package dev.mcpforge.manifest;

import com.fasterxml.jackson.databind.JsonNode;
import com.networknt.schema.AnnotationKeyword;
import com.networknt.schema.JsonMetaSchema;
import com.networknt.schema.JsonSchema;
import com.networknt.schema.JsonSchemaFactory;
import com.networknt.schema.SchemaLocation;
import com.networknt.schema.SchemaValidatorsConfig;
import com.networknt.schema.SpecVersion;
import com.networknt.schema.ValidationMessage;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.stereotype.Component;

/**
 * Validates manifests and manifest fragments against the shared JSON Schema (classpath copy of
 * {@code shared/schemas/mcpforge-manifest.schema.json}). Used for structural checks before data
 * is stored; linting and normalization remain the generator's job.
 */
@Component
public class ManifestSchemaValidator {

    public static final String SCHEMA_ID = "https://mcpforge.dev/schemas/manifest-v1.json";
    private static final int MAX_ERRORS = 100;

    public record SchemaError(String path, String message) {
    }

    private final JsonSchemaFactory factory;
    private final SchemaValidatorsConfig config;
    private final Map<String, JsonSchema> schemas = new ConcurrentHashMap<>();

    public ManifestSchemaValidator() {
        // Pydantic's OpenAPI-style "discriminator" stays a plain annotation: registering it as a
        // keyword would switch the validator into its OpenAPI discriminator mode.
        JsonMetaSchema metaSchema = JsonMetaSchema.builder(JsonMetaSchema.getV202012())
                .unknownKeywordFactory((keyword, context) -> new AnnotationKeyword(keyword))
                .build();
        this.factory = JsonSchemaFactory.builder(JsonSchemaFactory.getInstance(SpecVersion.VersionFlag.V202012))
                .metaSchema(metaSchema)
                .schemaMappers(m -> m.mapPrefix("https://mcpforge.dev/schemas/", "classpath:schema/"))
                .build();
        this.config = SchemaValidatorsConfig.builder().formatAssertionsEnabled(false).build();
        schema("");
    }

    public List<SchemaError> validateManifest(JsonNode manifest) {
        return validate("", manifest);
    }

    /**
     * Validates a fragment against a definition, e.g. {@code ToolSpec}. {@code IntegrationSpec}
     * denotes the item schema of {@code integrations} (a discriminated union without its own name).
     */
    public List<SchemaError> validateDefinition(String definition, JsonNode node) {
        return validate("IntegrationSpec".equals(definition) ? "#/properties/integrations/items"
                : "#/$defs/" + definition, node);
    }

    private List<SchemaError> validate(String fragment, JsonNode node) {
        Set<ValidationMessage> messages = schema(fragment).validate(node);
        return messages.stream()
                .map(m -> new SchemaError(path(m), message(m)))
                .distinct()
                .sorted(Comparator.comparing(SchemaError::path).thenComparing(SchemaError::message))
                .limit(MAX_ERRORS)
                .toList();
    }

    private JsonSchema schema(String fragment) {
        return schemas.computeIfAbsent(fragment,
                f -> factory.getSchema(SchemaLocation.of(SCHEMA_ID + (f.isEmpty() ? "" : f)), config));
    }

    /** Converts {@code $.tools[0].name} into {@code tools[0].name}. */
    private static String path(ValidationMessage message) {
        String location = message.getInstanceLocation() == null ? "$" : message.getInstanceLocation().toString();
        if (location.equals("$")) {
            return "";
        }
        return location.startsWith("$.") ? location.substring(2) : location.startsWith("$") ? location.substring(1)
                : location;
    }

    private static String message(ValidationMessage message) {
        String error = message.getError();
        return error != null ? error : message.getMessage();
    }
}
