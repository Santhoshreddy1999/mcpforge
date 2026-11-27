package dev.mcpforge.manifest;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fasterxml.jackson.dataformat.yaml.YAMLMapper;
import dev.mcpforge.support.IntegrationTest;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;

class ManifestSchemaTest {

    private static final Path SHARED_EXAMPLE = Path.of("..", "shared", "examples", "bike-manager.yaml");

    private final ManifestSchemaValidator validator = new ManifestSchemaValidator();

    @Test
    void bundledSeedIsAValidManifest() {
        assertThat(validator.validateManifest(IntegrationTest.bikeManagerManifest())).isEmpty();
    }

    @Test
    void bundledSeedMatchesTheSharedExample() throws Exception {
        assumeTrue(Files.isRegularFile(SHARED_EXAMPLE), "shared/ is not available");
        JsonNode shared = new YAMLMapper().readTree(SHARED_EXAMPLE.toFile());

        assertThat(IntegrationTest.bikeManagerManifest()).isEqualTo(shared);
    }

    @Test
    void reportsSchemaViolationsWithPaths() {
        ObjectNode manifest = IntegrationTest.bikeManagerManifest();
        ((ObjectNode) manifest.get("tools").get(0)).put("operation", "explode");
        manifest.put("kind", "Other");

        assertThat(validator.validateManifest(manifest))
                .extracting(ManifestSchemaValidator.SchemaError::path)
                .anySatisfy(path -> assertThat(path).contains("tools").contains("operation"))
                .anySatisfy(path -> assertThat(path).contains("kind"));
    }

    @Test
    void validatesSingleDefinitions() {
        ObjectNode tool = (ObjectNode) IntegrationTest.bikeManagerManifest().get("tools").get(0).deepCopy();
        assertThat(validator.validateDefinition("ToolSpec", tool)).isEmpty();

        tool.remove("handler");
        assertThat(validator.validateDefinition("ToolSpec", tool)).isNotEmpty();
    }
}
