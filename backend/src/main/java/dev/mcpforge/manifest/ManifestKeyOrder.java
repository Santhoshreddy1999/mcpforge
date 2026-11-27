package dev.mcpforge.manifest;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.IOException;
import java.io.InputStream;
import java.util.Iterator;
import java.util.Map;

/**
 * Restores the authored key order of manifest objects. PostgreSQL {@code jsonb} stores object keys
 * sorted by length, so stored fragments come back as {@code name, input, output, handler, ...}.
 * Keys of schema-defined objects are put back into the schema's property order (the order of
 * the generator's models); unknown keys follow in their stored order. Inside JSON Schema nodes
 * (tool inputs and outputs) the {@code required} properties are listed first, in the order of
 * {@code required}, since the original property order cannot be recovered from {@code jsonb}.
 * Ordering never changes values, so {@link JsonNode#equals} results are unaffected.
 */
public final class ManifestKeyOrder {

    private static final String SCHEMA_RESOURCE = "/schema/manifest-v1.json";
    private static final int MAX_DEPTH = 64;
    private static final JsonNode SCHEMA = load();

    private ManifestKeyOrder() {
    }

    public static ObjectNode manifest(ObjectNode manifest) {
        return (ObjectNode) order(manifest, SCHEMA, 0);
    }

    /** Orders an object of a named definition, e.g. {@code ToolSpec}, {@code ResourceSpec}, {@code PromptSpec}. */
    public static ObjectNode definition(String name, ObjectNode node) {
        JsonNode definition = SCHEMA.path("$defs").get(name);
        return definition == null ? node : (ObjectNode) order(node, definition, 0);
    }

    /** Orders an integration (a member of the discriminated {@code integrations} union). */
    public static ObjectNode integration(ObjectNode node) {
        return (ObjectNode) order(node, SCHEMA.path("properties").path("integrations").path("items"), 0);
    }

    private static JsonNode order(JsonNode value, JsonNode schema, int depth) {
        if (value == null || depth > MAX_DEPTH || !value.isContainerNode()) {
            return value;
        }
        JsonNode resolved = resolve(schema, value);
        if (resolved == null) {
            return value;
        }
        if (value.isArray()) {
            JsonNode items = resolved.get("items");
            if (items == null || !items.isObject()) {
                return value;
            }
            ArrayNode out = JsonNodeFactory.instance.arrayNode(value.size());
            value.forEach(child -> out.add(order(child, items, depth + 1)));
            return out;
        }
        JsonNode properties = resolved.path("properties");
        JsonNode additional = resolved.get("additionalProperties");
        ObjectNode out = JsonNodeFactory.instance.objectNode();
        if (properties.isObject() && !properties.isEmpty()) {
            Iterator<String> names = properties.fieldNames();
            while (names.hasNext()) {
                String name = names.next();
                JsonNode child = value.get(name);
                if (child != null) {
                    out.set(name, order(child, properties.get(name), depth + 1));
                }
            }
        }
        Iterator<Map.Entry<String, JsonNode>> fields = value.fields();
        while (fields.hasNext()) {
            Map.Entry<String, JsonNode> field = fields.next();
            if (!out.has(field.getKey())) {
                out.set(field.getKey(), additional != null && additional.isObject()
                        ? order(field.getValue(), additional, depth + 1) : field.getValue());
            }
        }
        return isSchemaNodeDefinition(resolved) ? requiredFirst(out) : out;
    }

    /** Within a JSON Schema node, lists required properties first (in {@code required} order). */
    private static ObjectNode requiredFirst(ObjectNode node) {
        JsonNode properties = node.get("properties");
        JsonNode required = node.get("required");
        if (!(properties instanceof ObjectNode props) || required == null || !required.isArray()
                || required.isEmpty()) {
            return node;
        }
        ObjectNode reordered = JsonNodeFactory.instance.objectNode();
        for (JsonNode name : required) {
            JsonNode child = props.get(name.asText());
            if (child != null) {
                reordered.set(name.asText(), child);
            }
        }
        props.fields().forEachRemaining(e -> {
            if (!reordered.has(e.getKey())) {
                reordered.set(e.getKey(), e.getValue());
            }
        });
        node.set("properties", reordered);
        return node;
    }

    /** Follows {@code $ref}s and picks the union member that applies to {@code value}. */
    private static JsonNode resolve(JsonNode schema, JsonNode value) {
        JsonNode current = schema;
        for (int i = 0; i < 16 && current != null; i++) {
            if (current.has("$ref")) {
                current = lookup(current.get("$ref").asText());
                continue;
            }
            JsonNode union = current.has("oneOf") ? current.get("oneOf")
                    : current.has("anyOf") ? current.get("anyOf") : null;
            if (union == null) {
                return current;
            }
            JsonNode discriminator = current.get("discriminator");
            if (discriminator != null && value.isObject()) {
                String property = discriminator.path("propertyName").asText();
                JsonNode target = discriminator.path("mapping").get(value.path(property).asText());
                current = target == null ? null : lookup(target.asText());
                continue;
            }
            current = firstMatching(union, value);
        }
        return null;
    }

    private static JsonNode firstMatching(JsonNode union, JsonNode value) {
        for (JsonNode member : union) {
            JsonNode target = member.has("$ref") ? lookup(member.get("$ref").asText()) : member;
            if (target == null) {
                continue;
            }
            String type = target.path("type").asText("");
            boolean matches = value.isObject()
                    ? type.equals("object") || target.has("properties") || target.has("additionalProperties")
                    : type.equals("array") || target.has("items");
            if (matches) {
                return member;
            }
        }
        return null;
    }

    private static JsonNode lookup(String ref) {
        if (!ref.startsWith("#")) {
            return null;
        }
        JsonNode node = SCHEMA.at(ref.substring(1));
        return node.isMissingNode() ? null : node;
    }

    private static boolean isSchemaNodeDefinition(JsonNode resolved) {
        return resolved == SCHEMA.path("$defs").get("SchemaNode");
    }

    private static JsonNode load() {
        try (InputStream in = ManifestKeyOrder.class.getResourceAsStream(SCHEMA_RESOURCE)) {
            if (in == null) {
                throw new IllegalStateException("Missing " + SCHEMA_RESOURCE);
            }
            return new ObjectMapper().readTree(in);
        } catch (IOException e) {
            throw new IllegalStateException("Cannot read " + SCHEMA_RESOURCE, e);
        }
    }
}
