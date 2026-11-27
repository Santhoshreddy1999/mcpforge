package dev.mcpforge.system;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import dev.mcpforge.support.IntegrationTest;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.DefaultApplicationArguments;
import org.springframework.test.context.TestPropertySource;

@TestPropertySource(properties = "mcpforge.demo-seed=true")
class DemoSeederIT extends IntegrationTest {

    @Autowired
    private DemoSeeder seeder;

    @Test
    void seedsTheDemoWorkspaceOnceWithoutFabricatedTelemetry() throws Exception {
        seeder.run(new DefaultApplicationArguments());
        seeder.run(new DefaultApplicationArguments());

        JsonNode auth = ok(postAs(null, "/api/v1/auth/login",
                Map.of("email", "demo@mcpforge.local", "password", "mcpforge-demo-2026")));
        Session demo = session(auth);
        assertThat(auth.path("memberships").get(0).path("organizationName").asText()).isEqualTo("Demo Workspace");

        JsonNode projects = ok(getAs(demo, "/api/v1/projects"));
        assertThat(projects.path("totalItems").asInt()).isEqualTo(1);
        JsonNode project = projects.path("items").get(0);
        assertThat(project.path("name").asText()).isEqualTo("Bike Manager");
        UUID projectId = UUID.fromString(project.path("id").asText());

        JsonNode tools = ok(getAs(demo, "/api/v1/projects/{id}/tools", projectId));
        assertThat(tools.size()).isEqualTo(6);
        assertThat(tools.findValuesAsText("name")).contains("add_fuel_entry", "calculate_mileage");

        assertThat(jdbc.queryForObject("SELECT count(*) FROM users", Integer.class)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM execution_logs", Integer.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM server_versions", Integer.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM mcp_servers", Integer.class)).isZero();
    }
}
