package dev.mcpforge.system;

import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.mcpforge.common.security.CurrentPrincipal;
import dev.mcpforge.common.web.ApiPaths;
import dev.mcpforge.system.SystemService.SystemHealth;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping(ApiPaths.BASE + "/system")
@Tag(name = "System")
public class SystemController {

    private final SystemService system;

    public SystemController(SystemService system) {
        this.system = system;
    }

    @GetMapping("/health")
    public SystemHealth health() {
        return system.health();
    }

    @GetMapping("/info")
    public ObjectNode info() {
        CurrentPrincipal.require();
        return system.info();
    }
}
