package dev.mcpforge.manifest;

import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.List;

/**
 * A manifest split along the storage model: project columns, the {@code settings} document
 * (sections without their own tables) and the specs of the child tables, in manifest order.
 */
public record ManifestParts(
        String slug,
        String displayName,
        String description,
        String domain,
        String language,
        ObjectNode settings,
        List<ObjectNode> integrations,
        List<ObjectNode> tools,
        List<ObjectNode> resources,
        List<ObjectNode> prompts) {
}
