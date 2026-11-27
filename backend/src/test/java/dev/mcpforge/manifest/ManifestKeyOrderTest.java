package dev.mcpforge.manifest;

import static dev.mcpforge.manifest.ManifestRoundTripTest.keys;
import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.Test;

class ManifestKeyOrderTest {

    private final ObjectMapper mapper = new ObjectMapper();

    @Test
    void ordersToolKeysLikeTheModel() throws Exception {
        ObjectNode stored = (ObjectNode) mapper.readTree("""
                {"name": "t", "input": {"type": "object"}, "tests": [], "output": {"type": "object"},
                 "handler": {"mode": "query", "type": "sql", "statement": "SELECT 1", "integration": "db"},
                 "x-custom": 1, "operation": "read", "description": "d"}
                """);

        ObjectNode ordered = ManifestKeyOrder.definition("ToolSpec", stored);

        assertThat(keys(ordered)).containsExactly("name", "description", "operation", "input", "output", "handler",
                "tests", "x-custom");
        assertThat(keys(ordered.get("handler"))).containsExactly("type", "integration", "statement", "mode");
        assertThat(ordered).isEqualTo(stored);
    }

    @Test
    void listsRequiredSchemaPropertiesFirst() throws Exception {
        ObjectNode stored = (ObjectNode) mapper.readTree("""
                {"name": "t", "input": {"required": ["since", "bike_id"], "type": "object",
                  "properties": {"limit": {"type": "integer", "minimum": 1, "description": "Max"},
                                 "since": {"format": "date", "type": "string"},
                                 "bike_id": {"type": "integer"}}}}
                """);

        ObjectNode ordered = ManifestKeyOrder.definition("ToolSpec", stored);

        assertThat(keys(ordered.get("input"))).containsExactly("type", "properties", "required");
        assertThat(keys(ordered.get("input").get("properties"))).containsExactly("since", "bike_id", "limit");
        assertThat(keys(ordered.get("input").get("properties").get("limit")))
                .containsExactly("type", "description", "minimum");
        assertThat(keys(ordered.get("input").get("properties").get("since"))).containsExactly("type", "format");
    }

    @Test
    void ordersIntegrationsByTheirDiscriminatedType() throws Exception {
        ObjectNode stored = (ObjectNode) mapper.readTree("""
                {"id": "db", "name": "DB", "type": "postgres", "readOnly": true, "description": "d"}
                """);

        assertThat(keys(ManifestKeyOrder.integration(stored)))
                .containsExactly("id", "name", "description", "type", "readOnly");
    }

    @Test
    void ordersTopLevelSections() throws Exception {
        ObjectNode stored = (ObjectNode) mapper.readTree("""
                {"auth": {"type": "none"}, "kind": "MCPServer", "tools": [], "runtime": {"http": {"port": 8000},
                 "language": "python"}, "metadata": {"version": "0.1.0", "name": "x"}, "apiVersion": "mcpforge.dev/v1"}
                """);

        ObjectNode ordered = ManifestKeyOrder.manifest(stored);

        assertThat(keys(ordered)).containsExactly("apiVersion", "kind", "metadata", "runtime", "auth", "tools");
        assertThat(keys(ordered.get("runtime"))).containsExactly("language", "http");
        assertThat(keys(ordered.get("metadata"))).containsExactly("name", "version");
    }

    @Test
    void unknownDefinitionsAreLeftAlone() throws Exception {
        ObjectNode stored = (ObjectNode) mapper.readTree("{\"b\": 1, \"a\": 2}");
        assertThat(ManifestKeyOrder.definition("NoSuchSpec", stored)).isSameAs(stored);
    }
}
