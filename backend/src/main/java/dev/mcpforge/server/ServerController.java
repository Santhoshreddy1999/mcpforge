package dev.mcpforge.server;

import com.fasterxml.jackson.databind.JsonNode;
import dev.mcpforge.common.web.ApiPaths;
import dev.mcpforge.server.ServerDtos.ServerDto;
import dev.mcpforge.server.ServerDtos.StartRequest;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping(ApiPaths.BASE + "/projects/{projectId}")
@Tag(name = "Servers")
public class ServerController {

    private final ServerService servers;
    private final ClientConfigService clientConfigs;

    public ServerController(ServerService servers, ClientConfigService clientConfigs) {
        this.servers = servers;
        this.clientConfigs = clientConfigs;
    }

    @GetMapping("/servers")
    public List<ServerDto> list(@PathVariable UUID projectId) {
        return servers.list(projectId);
    }

    @PostMapping("/servers/start")
    @ResponseStatus(HttpStatus.ACCEPTED)
    public ServerDto start(@PathVariable UUID projectId, @Valid @RequestBody(required = false) StartRequest request) {
        return servers.start(projectId, request == null ? null : request.environment(),
                request == null ? null : request.versionId());
    }

    @GetMapping("/servers/{serverId}")
    public ServerDto get(@PathVariable UUID projectId, @PathVariable UUID serverId) {
        return servers.get(projectId, serverId);
    }

    @PostMapping("/servers/{serverId}/stop")
    public ServerDto stop(@PathVariable UUID projectId, @PathVariable UUID serverId) {
        return servers.stop(projectId, serverId);
    }

    @PostMapping("/servers/{serverId}/restart")
    @ResponseStatus(HttpStatus.ACCEPTED)
    public ServerDto restart(@PathVariable UUID projectId, @PathVariable UUID serverId) {
        return servers.restart(projectId, serverId);
    }

    @GetMapping("/servers/{serverId}/logs")
    public JsonNode logs(@PathVariable UUID projectId, @PathVariable UUID serverId,
                         @RequestParam(required = false) Integer tail) {
        return servers.logs(projectId, serverId, tail);
    }

    @GetMapping("/client-configs")
    public JsonNode clientConfigs(@PathVariable UUID projectId, @RequestParam(required = false) UUID serverId,
                                  @RequestParam(required = false) String mode) {
        return clientConfigs.configs(projectId, serverId, mode);
    }
}
