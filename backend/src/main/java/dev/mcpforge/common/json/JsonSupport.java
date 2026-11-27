package dev.mcpforge.common.json;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fasterxml.jackson.dataformat.yaml.YAMLFactory;
import com.fasterxml.jackson.dataformat.yaml.YAMLGenerator;
import com.fasterxml.jackson.dataformat.yaml.YAMLMapper;
import dev.mcpforge.common.errors.ApiException;
import java.nio.charset.StandardCharsets;
import org.springframework.stereotype.Component;

/** JSON/YAML conversions shared by the manifest, export and client code. */
@Component
public class JsonSupport {

    private final ObjectMapper mapper;
    private final ObjectMapper strictJson;
    private final YAMLMapper yaml;

    public JsonSupport(ObjectMapper mapper) {
        this.mapper = mapper;
        this.strictJson = mapper.copy()
                .enable(JsonParser.Feature.STRICT_DUPLICATE_DETECTION)
                .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS);
        this.yaml = YAMLMapper.builder(YAMLFactory.builder().build())
                .disable(YAMLGenerator.Feature.WRITE_DOC_START_MARKER)
                .enable(YAMLGenerator.Feature.MINIMIZE_QUOTES)
                .enable(YAMLGenerator.Feature.LITERAL_BLOCK_STYLE)
                .enable(JsonParser.Feature.STRICT_DUPLICATE_DETECTION)
                .build();
    }

    public ObjectMapper mapper() {
        return mapper;
    }

    public ObjectNode object() {
        return mapper.createObjectNode();
    }

    public ArrayNode array() {
        return mapper.createArrayNode();
    }

    public JsonNode toTree(Object value) {
        return mapper.valueToTree(value);
    }

    public <T> T convert(Object value, Class<T> type) {
        return mapper.convertValue(value, type);
    }

    /** Parses manifest text: JSON when it starts with '{', YAML otherwise (as the generator does). */
    public JsonNode parseDocument(String text) {
        String trimmed = text == null ? "" : text.strip();
        if (trimmed.isEmpty()) {
            throw ApiException.validation("manifest", "Manifest is empty");
        }
        try {
            JsonNode node = trimmed.startsWith("{") ? strictJson.readTree(trimmed) : yaml.readTree(trimmed);
            if (node == null || !node.isObject()) {
                throw ApiException.validation("manifest", "Manifest must be a JSON or YAML object");
            }
            return node;
        } catch (JsonProcessingException e) {
            String location = e.getLocation() == null ? ""
                    : " (line " + e.getLocation().getLineNr() + ", column " + e.getLocation().getColumnNr() + ")";
            throw ApiException.validation("manifest", "Manifest could not be parsed" + location + ": "
                    + e.getOriginalMessage());
        }
    }

    public String toYaml(JsonNode node) {
        try {
            return yaml.writeValueAsString(node);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("YAML serialization failed", e);
        }
    }

    public String toPrettyJson(JsonNode node) {
        try {
            return mapper.copy().enable(SerializationFeature.INDENT_OUTPUT).writeValueAsString(node) + "\n";
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("JSON serialization failed", e);
        }
    }

    public int utf8Size(JsonNode node) {
        try {
            return mapper.writeValueAsString(node).getBytes(StandardCharsets.UTF_8).length;
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("JSON serialization failed", e);
        }
    }

    public String toJson(Object value) {
        try {
            return mapper.writeValueAsString(value);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("JSON serialization failed", e);
        }
    }

    /** Parses JSON produced by this application (e.g. jsonb columns read via JDBC). */
    public JsonNode parse(String text) {
        try {
            return mapper.readTree(text);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Stored JSON could not be parsed", e);
        }
    }
}
