package dev.mcpforge.project;

import dev.mcpforge.common.web.ApiPaths;
import dev.mcpforge.project.PermissionService.GrantRequest;
import dev.mcpforge.project.PermissionService.PermissionDto;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.util.List;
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
@RequestMapping(ApiPaths.BASE + "/projects/{projectId}/permissions")
@Tag(name = "Permissions")
public class PermissionController {

    private final PermissionService permissions;

    public PermissionController(PermissionService permissions) {
        this.permissions = permissions;
    }

    @GetMapping
    public List<PermissionDto> list(@PathVariable UUID projectId) {
        return permissions.list(projectId);
    }

    @PutMapping("/{userId}")
    public PermissionDto grant(@PathVariable UUID projectId, @PathVariable UUID userId,
                               @Valid @RequestBody GrantRequest request) {
        return permissions.grant(projectId, userId, request.role());
    }

    @DeleteMapping("/{userId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void revoke(@PathVariable UUID projectId, @PathVariable UUID userId) {
        permissions.revoke(projectId, userId);
    }
}
