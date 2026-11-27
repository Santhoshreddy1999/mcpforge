package dev.mcpforge.server;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.mcpforge.support.IntegrationTest;
import java.util.Map;
import org.junit.jupiter.api.Test;

class LaunchPlannerTest {

    @Test
    void devFixturesStandInForTheBikeDatabase() {
        assertThat(LaunchPlanner.fixtureConnectionVariables(IntegrationTest.bikeManagerManifest()))
                .containsExactly(Map.entry("BIKES_DB_DSN", "bikes_db"));
    }

    @Test
    void fixtureVariablesFollowTheIntegrationType() throws Exception {
        var manifest = new ObjectMapper().readTree("""
                {"integrations": [
                   {"id": "docs", "type": "mongodb"}, {"id": "cache", "type": "redis"},
                   {"id": "files", "type": "filesystem"}, {"id": "api", "type": "http"}],
                 "devFixtures": {"mongo": {"docs": []}, "redis": {"cache": {}}, "files": {"files": {}, "api": {}}}}
                """);

        assertThat(LaunchPlanner.fixtureConnectionVariables(manifest)).containsExactly(
                Map.entry("DOCS_URI", "docs"), Map.entry("CACHE_URL", "cache"), Map.entry("FILES_ROOT", "files"));
    }

    @Test
    void manifestsWithoutFixturesNeedRealConnections() throws Exception {
        assertThat(LaunchPlanner.fixtureConnectionVariables(new ObjectMapper().readTree("{}"))).isEmpty();
    }
}
