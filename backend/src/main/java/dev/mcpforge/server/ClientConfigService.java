package dev.mcpforge.server;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.mcpforge.client.GeneratorClient;
import dev.mcpforge.common.errors.ApiException;
import dev.mcpforge.common.json.Json;
import dev.mcpforge.manifest.EnvRequirementService;
import dev.mcpforge.manifest.ManifestAssembler;
import dev.mcpforge.project.Project;
import dev.mcpforge.project.ProjectAccess;
import dev.mcpforge.project.ProjectAccessService;
import dev.mcpforge.project.ProjectRole;
import dev.mcpforge.version.ServerVersionRepository;
import java.util.Comparator;
import java.util.UUID;
import org.springframework.stereotype.Service;

/**
 * MCP client configuration snippets rendered by the generator: {@code remote} points clients at
 * a running sandbox server, {@code local} at a generated project unpacked on the developer machine.
 */
@Service
public class ClientConfigService {

    private final ProjectAccessService access;
    private final McpServerRepository servers;
    private final ServerVersionRepository versions;
    private final ManifestAssembler assembler;
    private final GeneratorClient generator;

    public ClientConfigService(ProjectAccessService access, McpServerRepository servers,
                               ServerVersionRepository versions, ManifestAssembler assembler,
                               GeneratorClient generator) {
        this.access = access;
        this.servers = servers;
        this.versions = versions;
        this.assembler = assembler;
        this.generator = generator;
    }

    public JsonNode configs(UUID projectId, UUID serverId, String mode) {
        ProjectAccess pa = access.require(projectId, ProjectRole.VIEWER);
        Project project = pa.project();
        String m = mode == null || mode.isBlank() ? "remote" : mode;
        ObjectNode connection = Json.object();
        connection.put("serverName", project.getSlug());
        JsonNode manifest;
        switch (m) {
            case "remote" -> {
                McpServer server = serverId != null
                        ? servers.findByIdAndProjectId(serverId, projectId)
                        .orElseThrow(() -> ApiException.notFound("Server"))
                        : servers.findByProjectIdOrderByEnvironmentAsc(projectId).stream()
                        .filter(ClientConfigService::reachable)
                        .min(Comparator.comparing((McpServer s) ->
                                !EnvRequirementService.DEFAULT_ENVIRONMENT.equals(s.getEnvironment())))
                        .orElse(null);
                if (server == null || !reachable(server)) {
                    throw ApiException.serverNotRunning("Start a sandbox server to get remote client configurations");
                }
                manifest = server.getCurrentVersionId() == null ? null
                        : versions.findManifest(server.getCurrentVersionId()).orElse(null);
                if (manifest == null) {
                    manifest = assembler.assemble(project);
                }
                connection.put("transport", LaunchPlanner.SANDBOX_TRANSPORT);
                connection.put("url", server.getEndpointUrl());
            }
            case "local" -> {
                manifest = assembler.assemble(project);
                connection.put("transport", "stdio");
                connection.put("projectDir", "/path/to/" + project.getSlug());
            }
            default -> throw ApiException.validation("mode", "must be remote or local");
        }
        JsonNode response = generator.clientConfig(manifest, connection);
        JsonNode configs = response.path("configs");
        return configs.isArray() ? configs : Json.array();
    }

    private static boolean reachable(McpServer server) {
        return (server.getStatus() == McpServer.Status.RUNNING || server.getStatus() == McpServer.Status.UNHEALTHY)
                && server.getEndpointUrl() != null;
    }
}
