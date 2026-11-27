package dev.mcpforge.manifest;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.mcpforge.common.json.Json;
import dev.mcpforge.tool.ApprovalStatus;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Pure conversions between a manifest document and its stored parts. Tables are canonical:
 * {@link #split} extracts what is stored, {@link #assemble} rebuilds the manifest from it.
 */
public final class ManifestCodec {

    public static final String API_VERSION = "mcpforge.dev/v1";
    public static final String KIND = "MCPServer";
    public static final String DEFAULT_VERSION = "0.1.0";
    public static final List<String> SETTINGS_SECTIONS =
            List.of("runtime", "auth", "env", "security", "observability", "deployment", "devFixtures");

    private ManifestCodec() {
    }

    // ---------------------------------------------------------------------------------------------
    // Manifest -> parts
    // ---------------------------------------------------------------------------------------------

    public static ManifestParts split(JsonNode manifest) {
        JsonNode metadata = manifest.path("metadata");
        ObjectNode settings = Json.object();
        ObjectNode settingsMeta = settings.putObject("metadata");
        settingsMeta.put("version", Json.text(metadata, "version", DEFAULT_VERSION));
        ArrayNode tags = settingsMeta.putArray("tags");
        if (metadata.path("tags").isArray()) {
            metadata.get("tags").forEach(t -> tags.add(t.asText()));
        }
        for (String section : SETTINGS_SECTIONS) {
            JsonNode value = manifest.get(section);
            if (value != null && !value.isNull()) {
                settings.set(section, value.deepCopy());
            }
        }
        String language = Json.text(manifest.path("runtime"), "language", "python");
        return new ManifestParts(
                Json.text(metadata, "name"),
                Json.text(metadata, "displayName"),
                Json.text(metadata, "description", ""),
                Json.text(metadata, "domain"),
                language,
                settings,
                objects(manifest.get("integrations")),
                objects(manifest.get("tools")).stream().map(ManifestCodec::storedToolSpec).toList(),
                objects(manifest.get("resources")),
                objects(manifest.get("prompts")));
    }

    /** The stored form of a tool spec: the manifest object without {@code approval}. */
    public static ObjectNode storedToolSpec(ObjectNode spec) {
        ObjectNode copy = spec.deepCopy();
        copy.remove("approval");
        return copy;
    }

    private static List<ObjectNode> objects(JsonNode array) {
        List<ObjectNode> out = new ArrayList<>();
        if (array != null && array.isArray()) {
            array.forEach(item -> {
                if (item.isObject()) {
                    out.add(((ObjectNode) item).deepCopy());
                }
            });
        }
        return out;
    }

    // ---------------------------------------------------------------------------------------------
    // Parts -> manifest
    // ---------------------------------------------------------------------------------------------

    /** Project-level values needed to rebuild the manifest. */
    public record ProjectView(String slug, String name, String description, String domain, String language,
                              JsonNode settings) {
    }

    /** A stored tool with its approval columns. */
    public record ToolView(ObjectNode spec, boolean enabled, String operation, ApprovalStatus approval,
                           UUID approvedBy, Instant approvedAt, String approvalNote) {
    }

    /** A stored resource or prompt with its enabled column. */
    public record ItemView(ObjectNode spec, boolean enabled) {
    }

    public static ObjectNode assemble(ProjectView project, List<ObjectNode> integrations, List<ToolView> tools,
                                      List<ItemView> resources, List<ItemView> prompts,
                                      Map<UUID, String> approverLabels) {
        JsonNode settings = project.settings() == null ? Json.object() : project.settings();
        ObjectNode manifest = Json.object();
        manifest.put("apiVersion", API_VERSION);
        manifest.put("kind", KIND);

        ObjectNode metadata = manifest.putObject("metadata");
        metadata.put("name", project.slug());
        metadata.put("displayName", project.name());
        if (project.description() != null && !project.description().isEmpty()) {
            metadata.put("description", project.description());
        }
        JsonNode settingsMeta = settings.path("metadata");
        metadata.put("version", Json.text(settingsMeta, "version", DEFAULT_VERSION));
        if (project.domain() != null) {
            metadata.put("domain", project.domain());
        }
        if (settingsMeta.path("tags").isArray() && !settingsMeta.get("tags").isEmpty()) {
            metadata.set("tags", settingsMeta.get("tags").deepCopy());
        }

        putSection(manifest, settings, "runtime");
        if (manifest.get("runtime") instanceof ObjectNode runtime) {
            runtime.put("language", project.language());
        } else if (!"python".equals(project.language())) {
            manifest.putObject("runtime").put("language", project.language());
        }
        putSection(manifest, settings, "auth");
        putList(manifest, "integrations", integrations.stream().map(ObjectNode::deepCopy).toList());
        putList(manifest, "tools", tools.stream().map(t -> renderTool(t, approverLabels)).toList());
        putList(manifest, "resources", resources.stream().map(ManifestCodec::renderItem).toList());
        putList(manifest, "prompts", prompts.stream().map(ManifestCodec::renderItem).toList());
        for (String section : List.of("env", "security", "observability", "deployment", "devFixtures")) {
            putSection(manifest, settings, section);
        }
        return ManifestKeyOrder.manifest(manifest);
    }

    /** Renders a stored tool spec with {@code enabled} and {@code approval} mirrored from the columns. */
    public static ObjectNode renderTool(ToolView tool, Map<UUID, String> approverLabels) {
        ObjectNode out = Json.object();
        ObjectNode approval = approvalNode(tool, approverLabels);
        boolean approvalWritten = false;
        var fields = tool.spec().fields();
        while (fields.hasNext()) {
            var field = fields.next();
            if (field.getKey().equals("approval")) {
                continue;
            }
            if (field.getKey().equals("enabled")) {
                out.put("enabled", tool.enabled());
            } else {
                out.set(field.getKey(), field.getValue().deepCopy());
            }
            if (field.getKey().equals("operation") && approval != null) {
                out.set("approval", approval);
                approvalWritten = true;
            }
        }
        if (!tool.spec().has("enabled") && !tool.enabled()) {
            out.put("enabled", false);
        }
        if (approval != null && !approvalWritten) {
            out.set("approval", approval);
        }
        return ManifestKeyOrder.definition("ToolSpec", out);
    }

    private static ObjectNode approvalNode(ToolView tool, Map<UUID, String> approverLabels) {
        if ("read".equals(tool.operation()) && tool.approval() == ApprovalStatus.NOT_REQUIRED) {
            return null;
        }
        ObjectNode approval = Json.object();
        approval.put("status", tool.approval().wire());
        if (tool.approvedBy() != null) {
            String label = approverLabels.get(tool.approvedBy());
            approval.put("approvedBy", label != null ? label : tool.approvedBy().toString());
        }
        if (tool.approvedAt() != null) {
            approval.put("approvedAt", tool.approvedAt().toString());
        }
        if (tool.approvalNote() != null) {
            approval.put("note", tool.approvalNote());
        }
        return approval;
    }

    public static ObjectNode renderResource(ItemView item) {
        return ManifestKeyOrder.definition("ResourceSpec", renderItem(item));
    }

    public static ObjectNode renderPrompt(ItemView item) {
        return ManifestKeyOrder.definition("PromptSpec", renderItem(item));
    }

    private static ObjectNode renderItem(ItemView item) {
        ObjectNode out = item.spec().deepCopy();
        if (out.has("enabled") || !item.enabled()) {
            out.put("enabled", item.enabled());
        }
        return out;
    }

    private static void putSection(ObjectNode manifest, JsonNode settings, String section) {
        JsonNode value = settings.get(section);
        if (value == null || value.isNull() || (value.isContainerNode() && value.isEmpty())) {
            return;
        }
        manifest.set(section, value.deepCopy());
    }

    private static void putList(ObjectNode manifest, String key, List<ObjectNode> items) {
        if (!items.isEmpty()) {
            ArrayNode array = manifest.putArray(key);
            items.forEach(array::add);
        }
    }
}
