package dev.mcpforge.resource;

import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.mcpforge.common.web.ApiPaths;
import dev.mcpforge.resource.ResourceService.ResourceDto;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping(ApiPaths.BASE + "/projects/{projectId}/resources")
@Tag(name = "Resources")
public class ResourceController {

    public record EnabledRequest(@NotNull Boolean enabled) {
    }

    private final ResourceService resources;

    public ResourceController(ResourceService resources) {
        this.resources = resources;
    }

    @GetMapping
    public List<ResourceDto> list(@PathVariable UUID projectId) {
        return resources.list(projectId);
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public ResourceDto create(@PathVariable UUID projectId, @RequestBody ObjectNode spec) {
        return resources.create(projectId, spec);
    }

    @GetMapping("/{resourceId}")
    public ResourceDto get(@PathVariable UUID projectId, @PathVariable UUID resourceId) {
        return resources.get(projectId, resourceId);
    }

    @PutMapping("/{resourceId}")
    public ResourceDto update(@PathVariable UUID projectId, @PathVariable UUID resourceId,
                              @RequestBody ObjectNode spec) {
        return resources.update(projectId, resourceId, spec);
    }

    @PatchMapping("/{resourceId}")
    public ResourceDto patch(@PathVariable UUID projectId, @PathVariable UUID resourceId,
                             @Valid @RequestBody EnabledRequest request) {
        return resources.setEnabled(projectId, resourceId, request.enabled());
    }

    @DeleteMapping("/{resourceId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(@PathVariable UUID projectId, @PathVariable UUID resourceId) {
        resources.delete(projectId, resourceId);
    }
}
