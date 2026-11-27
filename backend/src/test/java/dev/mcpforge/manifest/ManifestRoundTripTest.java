package dev.mcpforge.manifest;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.mcpforge.support.IntegrationTest;
import dev.mcpforge.support.JsonbOrder;
import dev.mcpforge.tool.ApprovalPolicy;
import dev.mcpforge.tool.ApprovalStatus;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.UnaryOperator;
import org.junit.jupiter.api.Test;

class ManifestRoundTripTest {

    private static final UUID APPROVER = UUID.randomUUID();

    private final ObjectNode original = IntegrationTest.bikeManagerManifest();

    @Test
    void splitExtractsTheStoredParts() {
        ManifestParts parts = ManifestCodec.split(original);

        assertThat(parts.slug()).isEqualTo("bike-manager");
        assertThat(parts.displayName()).isEqualTo("Bike Manager");
        assertThat(parts.language()).isEqualTo("python");
        assertThat(parts.integrations()).hasSize(1);
        assertThat(parts.tools()).extracting(t -> t.path("name").asText()).containsExactly("list_bikes",
                "get_fuel_records", "add_fuel_entry", "calculate_mileage", "get_service_history",
                "get_expense_summary");
        assertThat(parts.tools()).allSatisfy(t -> assertThat(t.has("approval")).isFalse());
        assertThat(parts.resources()).hasSize(1);
        assertThat(parts.prompts()).hasSize(1);
        assertThat(parts.settings().path("metadata").path("tags").size()).isEqualTo(2);
        assertThat(parts.settings().has("devFixtures")).isTrue();
        assertThat(parts.settings().has("tools")).isFalse();
    }

    @Test
    void assembleReproducesTheBikeManagerManifest() {
        ObjectNode assembled = assemble(ManifestCodec.split(original), UnaryOperator.identity());

        assertThat(assembled).isEqualTo(original);
        assertThat(keys(assembled)).containsExactlyElementsOf(keys(original));
    }

    @Test
    void assembleRestoresKeyOrderAfterJsonbStorage() {
        ObjectNode assembled = assemble(ManifestCodec.split(original), JsonbOrder::apply);

        assertThat(assembled).isEqualTo(original);
        assertThat(keys(assembled)).containsExactlyElementsOf(keys(original));
        assertThat(keys(assembled.get("metadata"))).containsExactlyElementsOf(keys(original.get("metadata")));
        for (int i = 0; i < original.get("tools").size(); i++) {
            JsonNode authored = original.get("tools").get(i);
            JsonNode restored = assembled.get("tools").get(i);
            assertThat(keys(restored)).as(authored.path("name").asText()).containsExactlyElementsOf(keys(authored));
            assertThat(keys(restored.get("handler"))).as("model order").startsWith("type", "integration", "statement");
            assertThat(keys(restored.get("input"))).containsExactlyElementsOf(keys(authored.get("input")));
        }
        JsonNode addFuel = assembled.get("tools").get(2);
        assertThat(keys(addFuel.get("input").get("properties"))).containsExactly("bike_id", "filled_at", "litres",
                "price_per_litre", "odometer_km", "station");
        assertThat(keys(assembled.get("resources").get(0)))
                .containsExactlyElementsOf(keys(original.get("resources").get(0)));
        assertThat(keys(assembled.get("prompts").get(0))).containsExactlyElementsOf(keys(original.get("prompts").get(0)));
    }

    @Test
    void storedApprovalColumnsAreMirroredIntoTheManifest() {
        ManifestParts parts = ManifestCodec.split(original);
        List<ManifestCodec.ToolView> tools = parts.tools().stream()
                .map(spec -> new ManifestCodec.ToolView(spec, true, ApprovalPolicy.operation(spec),
                        ApprovalPolicy.initialStatus(ApprovalPolicy.operation(spec)), null, null, null))
                .toList();

        ObjectNode assembled = ManifestCodec.assemble(project(parts), parts.integrations(), tools, List.of(),
                List.of(), Map.of());

        JsonNode addFuel = assembled.get("tools").get(2);
        assertThat(addFuel.path("approval").path("status").asText()).isEqualTo("pending");
        assertThat(addFuel.path("approval").has("approvedBy")).isFalse();
        assertThat(assembled.get("tools").get(0).has("approval")).as("read tools carry no approval").isFalse();
        assertThat(assembled.has("resources")).isFalse();
    }

    @Test
    void disabledToolsAreRenderedAsDisabled() {
        ObjectNode spec = (ObjectNode) original.get("tools").get(0).deepCopy();
        ObjectNode rendered = ManifestCodec.renderTool(new ManifestCodec.ToolView(spec, false, "read",
                ApprovalStatus.NOT_REQUIRED, null, null, null), Map.of());

        assertThat(rendered.path("enabled").asBoolean(true)).isFalse();
        assertThat(keys(rendered).indexOf("enabled")).isLessThan(keys(rendered).indexOf("input"));
    }

    private ObjectNode assemble(ManifestParts parts, UnaryOperator<JsonNode> storage) {
        List<ManifestCodec.ToolView> tools = new ArrayList<>();
        for (int i = 0; i < parts.tools().size(); i++) {
            ObjectNode spec = (ObjectNode) storage.apply(parts.tools().get(i));
            JsonNode authoredApproval = original.get("tools").get(i).path("approval");
            String operation = ApprovalPolicy.operation(spec);
            ApprovalStatus status = authoredApproval.isObject()
                    ? ApprovalStatus.valueOf(authoredApproval.path("status").asText().toUpperCase())
                    : ApprovalPolicy.initialStatus(operation);
            tools.add(new ManifestCodec.ToolView(spec, spec.path("enabled").asBoolean(true), operation, status,
                    authoredApproval.has("approvedBy") ? APPROVER : null, null,
                    authoredApproval.has("note") ? authoredApproval.path("note").asText() : null));
        }
        List<ObjectNode> integrations = parts.integrations().stream().map(n -> (ObjectNode) storage.apply(n))
                .toList();
        List<ManifestCodec.ItemView> resources = parts.resources().stream()
                .map(n -> new ManifestCodec.ItemView((ObjectNode) storage.apply(n), true)).toList();
        List<ManifestCodec.ItemView> prompts = parts.prompts().stream()
                .map(n -> new ManifestCodec.ItemView((ObjectNode) storage.apply(n), true)).toList();
        ManifestParts stored = new ManifestParts(parts.slug(), parts.displayName(), parts.description(),
                parts.domain(), parts.language(), (ObjectNode) storage.apply(parts.settings()), integrations,
                List.of(), List.of(), List.of());
        return ManifestCodec.assemble(project(stored), integrations, tools, resources, prompts,
                Map.of(APPROVER, "owner@example.com"));
    }

    private static ManifestCodec.ProjectView project(ManifestParts parts) {
        return new ManifestCodec.ProjectView(parts.slug(), parts.displayName(), parts.description(), parts.domain(),
                parts.language(), parts.settings());
    }

    static List<String> keys(JsonNode node) {
        List<String> keys = new ArrayList<>();
        Iterator<String> names = node.fieldNames();
        names.forEachRemaining(keys::add);
        return keys;
    }
}
