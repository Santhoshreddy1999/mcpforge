package dev.mcpforge.environment;

import dev.mcpforge.common.web.ApiPaths;
import dev.mcpforge.environment.EnvironmentService.EnvironmentDto;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping(ApiPaths.BASE + "/projects/{projectId}/environments")
@Tag(name = "Environments")
public class EnvironmentController {

    public record PutEnvironmentRequest(@NotNull Map<String, String> variables) {
    }

    private final EnvironmentService service;

    public EnvironmentController(EnvironmentService service) {
        this.service = service;
    }

    @GetMapping
    public List<EnvironmentDto> list(@PathVariable UUID projectId) {
        return service.list(projectId);
    }

    @PutMapping("/{name}")
    public EnvironmentDto put(@PathVariable UUID projectId, @PathVariable String name,
                              @Valid @RequestBody PutEnvironmentRequest request) {
        return service.put(projectId, name, request.variables());
    }

    @DeleteMapping("/{name}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(@PathVariable UUID projectId, @PathVariable String name) {
        service.delete(projectId, name);
    }
}
